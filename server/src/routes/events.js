const express = require('express');
const yazl = require('yazl');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const {
  generateEventCode,
  readStoredPhoto,
  extensionForMime,
  upload,
  prepareUploadedImage,
  discardUploadedFile,
  removeStoredFile,
} = require('../utils/upload');
const {
  mapStripRow,
  mapStripRows,
  deleteStripById,
  deleteEventAndFiles,
  parseLookJson,
  storedKeysForStrip,
} = require('../utils/stripHelpers');
const { lookJsonFromBody, applyLookToEvent, saveStripLook } = require('../utils/stripLook');
const {
  closeExpiredEventsQuietly,
  readInstant,
  toDateOnly,
  findOverlappingEvent,
  hostPhotosLocked,
} = require('../utils/eventSchedule');
const { readPage, pageOf } = require('../utils/pagination');
const { isEventCreationEnabled, getMaxEventUploads } = require('../utils/settings');
const { getTicketAccount, spendEventTicket, addTickets } = require('../utils/tickets');
const {
  parseAllowedLayouts,
  serializeAllowedLayouts,
  readAllowedLayouts,
  estimateEventStripLimit,
} = require('../utils/eventLayouts');

const router = express.Router();

const hostUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.HOST_UPLOAD_RATE_MAX || 80),
  message: 'Too many uploads. Please wait a few minutes and try again.',
});

/** A name that is safe inside a ZIP and in a download header: letters, digits, "_", "." and "-". */
function safeFileName(value, fallback) {
  const cleaned = String(value || '')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function sendEventError(res, err, message) {
  if (err.status === 400) {
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  if (err.code === 'ER_BAD_FIELD_ERROR') {
    return res.status(500).json({
      error: `${message}. Database is missing an events column — redeploy so init-db can migrate it.`,
    });
  }
  if (err.code === 'ER_DATA_TOO_LONG') {
    return res.status(400).json({
      error: 'Strip look defaults are too large. Use a smaller background photo or a solid color.',
    });
  }
  return res.status(500).json({ error: message });
}

function normalizeHashtags(value) {
  if (!value) return null;
  const tags = String(value)
    .split(/[\s,]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));
  return tags.length ? tags.join(' ') : null;
}

function normalizeDefaultStripTitle(value, fallback = null) {
  if (value === undefined) return fallback;
  const next = String(value || '').trim().slice(0, 140);
  return next || null;
}

const MAX_DEFAULT_STRIP_LOOK_CHARS = 700_000;

function normalizeDefaultStripLook(value, fallback = null) {
  if (value === undefined) return fallback;
  if (value === null || value === '') return null;
  const parsed = parseLookJson(value);
  if (!parsed) return null;
  const json = JSON.stringify(parsed);
  if (json.length > MAX_DEFAULT_STRIP_LOOK_CHARS) {
    throw badRequest(
      'Background photo is too large for event defaults. Use a smaller image (under about 500 KB) or a solid color.'
    );
  }
  return json;
}

function mapEvent(row, { adminMaxEventUploads } = {}) {
  const isActive = !!row.is_active;
  const allowedLayouts = parseAllowedLayouts(row.allowed_layouts);
  const adminMax = adminMaxEventUploads != null ? Number(adminMaxEventUploads) : null;
  const suggestedMaxEventUploads =
    adminMax != null ? estimateEventStripLimit(adminMax, allowedLayouts) : undefined;
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    hostName: row.host_name || null,
    eventDate: toDateOnly(row.event_date),
    startsAt: row.starts_at || null,
    endsAt: row.ends_at || null,
    location: row.location || null,
    welcomeMessage: row.welcome_message || null,
    hashtags: row.hashtags || null,
    defaultStripTitle: row.default_strip_title || null,
    defaultStripLook: parseLookJson(row.default_strip_look_json),
    stripsEnabled: row.strips_enabled == null ? false : !!row.strips_enabled,
    allowedLayouts,
    suggestedMaxEventUploads,
    code: row.code,
    isActive,
    status: isActive ? 'active' : 'completed',
    completedAt: row.completed_at || null,
    createdAt: row.created_at,
    stripCount: row.strip_count != null ? Number(row.strip_count) : undefined,
    guestCount: row.guest_count != null ? Number(row.guest_count) : undefined,
  };
}

async function mapEventRow(row) {
  const adminMaxEventUploads = await getMaxEventUploads();
  return mapEvent(row, { adminMaxEventUploads });
}

function readEventFields(body, fallback = {}) {
  const name = body.name != null ? String(body.name).trim() : fallback.name;
  const hostName =
    body.hostName != null ? String(body.hostName).trim() || null : fallback.host_name ?? null;
  // undefined keeps the stored date; null or '' clears it.
  const eventDate =
    body.eventDate !== undefined
      ? String(body.eventDate ?? '').trim() || null
      : fallback.event_date ?? null;
  const startsAt = readInstant(body.startsAt, fallback.starts_at, 'Start time');
  const endsAt = readInstant(body.endsAt, fallback.ends_at, 'End time');
  if (startsAt && endsAt && endsAt <= startsAt) {
    throw badRequest('The end time must be after the start time.');
  }
  const location =
    body.location != null ? String(body.location).trim() || null : fallback.location ?? null;
  const welcomeMessage =
    body.welcomeMessage != null
      ? String(body.welcomeMessage).trim() || null
      : fallback.welcome_message ?? null;
  const hashtags =
    body.hashtags != null
      ? normalizeHashtags(body.hashtags)
      : fallback.hashtags ?? null;
  const defaultStripTitle = normalizeDefaultStripTitle(
    body.defaultStripTitle,
    fallback.default_strip_title ?? null
  );
  const defaultStripLookJson = normalizeDefaultStripLook(
    body.defaultStripLook,
    fallback.default_strip_look_json ?? null
  );
  const stripsEnabled =
    body.stripsEnabled != null
      ? body.stripsEnabled ? 1 : 0
      : fallback.strips_enabled != null
        ? fallback.strips_enabled
        : 0;
  const allowedLayouts = readAllowedLayouts(body, fallback.allowed_layouts);

  return {
    name,
    hostName,
    eventDate,
    startsAt,
    endsAt,
    location,
    welcomeMessage,
    hashtags,
    defaultStripTitle,
    defaultStripLookJson,
    stripsEnabled,
    allowedLayouts,
  };
}

function requireEventDetails(fields) {
  if (!fields.name) throw badRequest('Event title is required');
  if (!fields.hostName) throw badRequest('Host is required');
  if (!fields.eventDate) throw badRequest('Event date is required');
  if (!fields.startsAt) throw badRequest('Start time is required');
  if (!fields.endsAt) throw badRequest('End time is required');
  if (!fields.location) throw badRequest('Location is required');
  if (!fields.welcomeMessage) throw badRequest('Welcome message is required');
}

router.use(requireAuth);

// Events past their end time are closed before any host request reads them,
// so the dashboard never shows an ended event as live.
router.use(async (_req, _res, next) => {
  await closeExpiredEventsQuietly();
  next();
});

router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT e.*, COUNT(s.id) AS strip_count
       FROM events e
       LEFT JOIN strips s ON s.event_id = e.id
       WHERE e.owner_id = ?
       GROUP BY e.id
       ORDER BY e.created_at DESC`,
      [req.user.id]
    );
    const canCreate = await isEventCreationEnabled();
    const tickets = await getTicketAccount(req.user.id);
    const adminMaxEventUploads = await getMaxEventUploads();
    res.json({
      events: rows.map((row) => mapEvent(row, { adminMaxEventUploads })),
      canCreate,
      maxEventUploads: adminMaxEventUploads,
      ...tickets,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list events' });
  }
});

router.post('/', async (req, res) => {
  let spentTicket = false;
  try {
    const fields = readEventFields(req.body);
    requireEventDetails(fields);
    if (fields.endsAt && fields.endsAt <= new Date()) {
      return res.status(400).json({ error: 'That end time has already passed. Choose a later time.' });
    }

    if (!(await isEventCreationEnabled())) {
      return res.status(403).json({ error: 'Event creation is turned off.' });
    }

    const overlap = await findOverlappingEvent(req.user.id, fields.startsAt, fields.endsAt);
    if (overlap) {
      return res.status(409).json({
        error: `You already have an event scheduled then (“${overlap.name}”). Pick a different time.`,
        code: 'EVENT_SCHEDULE_OVERLAP',
        conflictingEventId: overlap.id,
      });
    }

    spentTicket = await spendEventTicket(req.user.id);
    if (!spentTicket) {
      return res.status(402).json({
        error: 'An event ticket is required. Buy a pack or win Photo of the Week 3 times.',
        code: 'EVENT_TICKET_REQUIRED',
      });
    }

    let code = generateEventCode();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const [result] = await pool.query(
          `INSERT INTO events
            (owner_id, name, host_name, event_date, starts_at, ends_at, location,
             welcome_message, hashtags, default_strip_title, default_strip_look_json,
             strips_enabled, allowed_layouts, code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            req.user.id,
            fields.name,
            fields.hostName,
            fields.eventDate,
            fields.startsAt,
            fields.endsAt,
            fields.location,
            fields.welcomeMessage,
            fields.hashtags,
            fields.defaultStripTitle,
            fields.defaultStripLookJson,
            fields.stripsEnabled,
            serializeAllowedLayouts(fields.allowedLayouts),
            code,
          ]
        );
        const [rows] = await pool.query('SELECT * FROM events WHERE id = ?', [result.insertId]);
        return res.status(201).json({
          event: await mapEventRow({ ...rows[0], strip_count: 0 }),
        });
      } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
          code = generateEventCode();
          continue;
        }
        throw err;
      }
    }
    await addTickets(req.user.id, 1);
    spentTicket = false;
    res.status(500).json({ error: 'Could not generate unique event code' });
  } catch (err) {
    if (spentTicket) {
      await addTickets(req.user.id, 1).catch(() => {});
    }
    sendEventError(res, err, 'Failed to create event');
  }
});

router.get('/:id', async (req, res) => {
  try {
    // The totals are counted here because the gallery is loaded a page at a
    // time, so the page in hand no longer says how many photos or guests there are.
    const [rows] = await pool.query(
      `SELECT e.*, COUNT(s.id) AS strip_count, COUNT(DISTINCT s.guest_key) AS guest_count
       FROM events e
       LEFT JOIN strips s ON s.event_id = e.id
       WHERE e.id = ? AND e.owner_id = ?
       GROUP BY e.id`,
      [req.params.id, req.user.id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Event not found' });
    }
    res.json({ event: await mapEventRow(rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load event' });
  }
});

// Download All: every photo of the event in one ZIP, streamed straight from disk.
// Photos are decrypted and added one at a time so a large gallery cannot OOM the process.
router.get('/:id/download', async (req, res) => {
  try {
    const [events] = await pool.query(
      'SELECT id, name, is_active, starts_at FROM events WHERE id = ? AND owner_id = ? LIMIT 1',
      [req.params.id, req.user.id]
    );
    if (!events.length) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (hostPhotosLocked(events[0])) {
      return res.status(403).json({
        error: 'Guest photos unlock when the event starts.',
      });
    }

    const [rows] = await pool.query(
      'SELECT id, title, image_url FROM strips WHERE event_id = ? ORDER BY id ASC',
      [events[0].id]
    );

    // Decrypt the first readable strip before opening the ZIP response so a
    // missing gallery still returns a clean JSON 404 (not a broken archive).
    let startAt = -1;
    let firstPhoto = null;
    for (let i = 0; i < rows.length; i += 1) {
      // One laid-out strip per guest session (preview already has layout + saved look).
      firstPhoto = await readStoredPhoto(rows[i].image_url);
      if (firstPhoto) {
        startAt = i;
        break;
      }
    }
    if (startAt < 0) {
      return res.status(404).json({ error: 'No photos to download' });
    }

    const zip = new yazl.ZipFile();
    zip.on('error', (err) => {
      console.error(err);
      res.destroy(err);
    });

    res.set('Content-Type', 'application/zip');
    res.set(
      'Content-Disposition',
      `attachment; filename="${safeFileName(events[0].name, 'event')}-photos.zip"`
    );
    zip.outputStream.pipe(res);

    let added = 0;
    const addPhoto = (row, photo) => {
      added += 1;
      const number = String(added).padStart(3, '0');
      const name = `${number}-${safeFileName(row.title, 'strip')}${extensionForMime(photo.mime)}`;
      // Images are already compressed, so they are stored as they are.
      zip.addBuffer(photo.buffer, name, { compress: false });
    };

    addPhoto(rows[startAt], firstPhoto);
    for (let i = startAt + 1; i < rows.length; i += 1) {
      const photo = await readStoredPhoto(rows[i].image_url);
      if (photo) addPhoto(rows[i], photo);
    }

    zip.end();
  } catch (err) {
    console.error(err);
    if (res.headersSent) {
      res.destroy(err);
      return;
    }
    res.status(500).json({ error: 'Failed to download photos' });
  }
});

router.get('/:id/strips', async (req, res) => {
  try {
    const [events] = await pool.query(
      'SELECT id, is_active, starts_at FROM events WHERE id = ? AND owner_id = ? LIMIT 1',
      [req.params.id, req.user.id]
    );
    if (!events.length) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (hostPhotosLocked(events[0])) {
      return res.json({ strips: [], hasMore: false, nextCursor: null, photosLocked: true });
    }

    const { limit, before } = readPage(req.query);
    const [rows] = await pool.query(
      `SELECT id, user_id, guest_key, event_id, title, image_url, layout_id, photo_urls, look_json, created_at
       FROM strips
       WHERE event_id = ? AND (? IS NULL OR id < ?)
       ORDER BY id DESC
       LIMIT ?`,
      [events[0].id, before, before, limit + 1]
    );
    const { page, hasMore, nextCursor } = pageOf(rows, limit);
    res.json({ strips: await mapStripRows(page), hasMore, nextCursor });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load event strips' });
  }
});

router.get('/:id/strips/:stripId', async (req, res) => {
  try {
    const [events] = await pool.query(
      'SELECT id, is_active, starts_at FROM events WHERE id = ? AND owner_id = ? LIMIT 1',
      [req.params.id, req.user.id]
    );
    if (!events.length) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (hostPhotosLocked(events[0])) {
      return res.status(403).json({
        error: 'Guest photos unlock when the event starts.',
      });
    }

    const [rows] = await pool.query(
      'SELECT * FROM strips WHERE id = ? AND event_id = ? LIMIT 1',
      [req.params.stripId, events[0].id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Strip not found' });
    }
    res.json({ strip: await mapStripRow(rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load strip' });
  }
});

router.patch('/:id/strips/:stripId', hostUploadLimiter, upload.single('image'), async (req, res) => {
  let committed = false;
  let newImageKey = null;
  try {
    const [events] = await pool.query(
      'SELECT id, is_active, starts_at FROM events WHERE id = ? AND owner_id = ? LIMIT 1',
      [req.params.id, req.user.id]
    );
    if (!events.length) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (hostPhotosLocked(events[0])) {
      return res.status(403).json({
        error: 'Guest photos unlock when the event starts.',
      });
    }

    const [rows] = await pool.query(
      'SELECT * FROM strips WHERE id = ? AND event_id = ? LIMIT 1',
      [req.params.stripId, events[0].id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Strip not found' });
    }

    const lookJson = lookJsonFromBody(req.body);
    if (!req.file && lookJson == null) {
      return res.status(400).json({ error: 'Nothing to update' });
    }
    if (req.file) {
      newImageKey = await prepareUploadedImage(req.file);
    }

    await saveStripLook(pool, {
      eventId: events[0].id,
      stripId: rows[0].id,
      lookJson,
      imageKey: newImageKey,
      applyToEvent: applyLookToEvent(req.body),
    });
    committed = true;

    if (newImageKey && rows[0].image_url && rows[0].image_url !== newImageKey) {
      const keep = new Set(storedKeysForStrip({ ...rows[0], image_url: newImageKey }));
      if (!keep.has(rows[0].image_url)) await removeStoredFile(rows[0].image_url);
    }

    const [updated] = await pool.query('SELECT * FROM strips WHERE id = ?', [rows[0].id]);
    res.json({ strip: await mapStripRow(updated[0]) });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    const message =
      status === 400 || status === 503 ? err.message : 'Failed to update strip';
    res.status(status).json({ error: message });
  } finally {
    if (!committed) {
      await discardUploadedFile(req.file);
      if (newImageKey) await removeStoredFile(newImageKey);
    }
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const [events] = await pool.query(
      'SELECT * FROM events WHERE id = ? AND owner_id = ? LIMIT 1',
      [req.params.id, req.user.id]
    );
    if (!events.length) {
      return res.status(404).json({ error: 'Event not found' });
    }

    const current = events[0];
    const fields = readEventFields(req.body, current);
    if (req.body.isActive && !current.is_active) {
      return res.status(400).json({ error: 'A completed event cannot be reopened.' });
    }
    const isActive =
      req.body.isActive != null ? (req.body.isActive ? 1 : 0) : current.is_active;

    if (!fields.name) {
      return res.status(400).json({ error: 'Event title is required' });
    }

    // Ending an event marks it completed for History. It stays completed.
    let completedAt = current.completed_at;
    if (req.body.isActive != null && !isActive) {
      completedAt = current.completed_at || new Date();
    }

    if (isActive && fields.endsAt && fields.endsAt <= new Date() && req.body.endsAt !== undefined) {
      return res.status(400).json({
        error: 'That end time has already passed. Choose a later time, or end the event from its dashboard.',
      });
    }

    if (isActive && fields.startsAt && fields.endsAt) {
      const overlap = await findOverlappingEvent(req.user.id, fields.startsAt, fields.endsAt, {
        excludeEventId: Number(req.params.id),
      });
      if (overlap) {
        return res.status(409).json({
          error: `You already have an event scheduled then (“${overlap.name}”). Pick a different time.`,
          code: 'EVENT_SCHEDULE_OVERLAP',
          conflictingEventId: overlap.id,
        });
      }
    }

    await pool.query(
      `UPDATE events
       SET name = ?, host_name = ?, event_date = ?, starts_at = ?, ends_at = ?, location = ?,
           welcome_message = ?, hashtags = ?, default_strip_title = ?, default_strip_look_json = ?,
           strips_enabled = ?, allowed_layouts = ?,
           is_active = ?, completed_at = ?
       WHERE id = ?`,
      [
        fields.name,
        fields.hostName,
        fields.eventDate,
        fields.startsAt,
        fields.endsAt,
        fields.location,
        fields.welcomeMessage,
        fields.hashtags,
        fields.defaultStripTitle,
        fields.defaultStripLookJson,
        fields.stripsEnabled,
        serializeAllowedLayouts(fields.allowedLayouts),
        isActive,
        completedAt,
        req.params.id,
      ]
    );

    const [rows] = await pool.query(
      `SELECT e.*, COUNT(s.id) AS strip_count, COUNT(DISTINCT s.guest_key) AS guest_count
       FROM events e
       LEFT JOIN strips s ON s.event_id = e.id
       WHERE e.id = ?
       GROUP BY e.id`,
      [req.params.id]
    );

    res.json({ event: await mapEventRow(rows[0]) });
  } catch (err) {
    sendEventError(res, err, 'Failed to update event');
  }
});

// Host moderation: remove one photo from the host's own event gallery.
// The join on owner_id means a host can never touch another host's photos.
router.delete('/:id/strips/:stripId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT s.id
       FROM strips s
       JOIN events e ON e.id = s.event_id
       WHERE s.id = ? AND s.event_id = ? AND e.owner_id = ?
       LIMIT 1`,
      [req.params.stripId, req.params.id, req.user.id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Photo not found' });
    }

    await deleteStripById(rows[0].id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to remove photo' });
  }
});

// Deletes the event, every photo uploaded to it, and the stored image files.
router.delete('/:id', async (req, res) => {
  try {
    const [events] = await pool.query(
      'SELECT id FROM events WHERE id = ? AND owner_id = ? LIMIT 1',
      [req.params.id, req.user.id]
    );
    if (!events.length) {
      return res.status(404).json({ error: 'Event not found' });
    }

    await deleteEventAndFiles(events[0].id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete event' });
  }
});

module.exports = router;
