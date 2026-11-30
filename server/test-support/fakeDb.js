// An in-memory stand-in for the MySQL pool, so the route tests run without a
// database. It understands exactly the statements the routes send; anything
// else throws, which makes a changed query show up as a failing test instead
// of silently passing.

const db = require('../src/db');

function createFakeDb() {
  const tables = { users: [], events: [], strips: [], picks: [], likes: [], payments: [], settings: new Map() };
  const ids = { users: 0, events: 0, strips: 0, picks: 0, likes: 0, payments: 0 };

  const insert = (table, row) => {
    ids[table] += 1;
    const saved = { id: ids[table], created_at: new Date(), ...row };
    tables[table].push(saved);
    return saved;
  };
  const eventStrips = (eventId) => tables.strips.filter((s) => s.event_id === Number(eventId));
  const withCounts = (event) => {
    const strips = eventStrips(event.id);
    return {
      ...event,
      strip_count: strips.length,
      guest_count: new Set(strips.map((s) => s.guest_key).filter(Boolean)).size,
    };
  };
  // Newest first, optionally only rows older than the `before` id, capped at `limit`.
  const page = (rows, before, limit) =>
    rows
      .filter((row) => before == null || row.id < before)
      .sort((a, b) => b.id - a.id)
      .slice(0, limit);

  const handlers = [
    // ---- users
    [/^SELECT event_tickets, potw_wins FROM users WHERE id = \?/, ([id]) =>
      [tables.users.filter((u) => u.id === Number(id))]],
    [/^SELECT potw_wins FROM users WHERE id = \?/, ([id]) =>
      [tables.users.filter((u) => u.id === Number(id))]],
    [/^UPDATE users SET event_tickets = event_tickets \+ \? WHERE id = \?/, ([count, id]) => {
      const user = tables.users.find((u) => u.id === Number(id));
      if (!user) return [{ affectedRows: 0 }];
      user.event_tickets = Number(user.event_tickets || 0) + Number(count);
      return [{ affectedRows: 1 }];
    }],
    [/^UPDATE users SET event_tickets = event_tickets - 1 WHERE id = \? AND event_tickets > 0/, ([id]) => {
      const user = tables.users.find((u) => u.id === Number(id));
      if (!user || Number(user.event_tickets || 0) < 1) return [{ affectedRows: 0 }];
      user.event_tickets = Number(user.event_tickets) - 1;
      return [{ affectedRows: 1 }];
    }],
    [/^UPDATE users SET potw_wins = potw_wins \+ 1 WHERE id = \?/, ([id]) => {
      const user = tables.users.find((u) => u.id === Number(id));
      if (!user) return [{ affectedRows: 0 }];
      user.potw_wins = Number(user.potw_wins || 0) + 1;
      return [{ affectedRows: 1 }];
    }],
    [/^SELECT user_id FROM strips WHERE id = \?/, ([id]) =>
      [tables.strips.filter((s) => s.id === Number(id)).map((s) => ({ user_id: s.user_id }))]],
    [/^INSERT INTO payments \(user_id, event_id, amount, currency, type, status, note\) VALUES \(\?, NULL, \?, 'PHP', 'event_hosting', 'pending', \?\)/, ([user_id, amount, note]) =>
      [{ insertId: insert('payments', { user_id, event_id: null, amount, currency: 'PHP', type: 'event_hosting', status: 'pending', note }).id }]],
    [/^INSERT INTO payments \(user_id, event_id, amount, currency, type, status, note\) VALUES \(\?, \?, \?, \?, \?, \?, \?\)/, ([user_id, event_id, amount, currency, type, status, note]) =>
      [{ insertId: insert('payments', { user_id, event_id, amount, currency, type, status, note }).id }]],
    [/^SELECT \* FROM payments WHERE id = \?/, ([id]) =>
      [tables.payments.filter((p) => p.id === Number(id))]],
    [/^UPDATE payments SET status = 'paid' WHERE id = \? AND status = 'pending'/, ([id]) => {
      const row = tables.payments.find((p) => p.id === Number(id) && p.status === 'pending');
      if (!row) return [{ affectedRows: 0 }];
      row.status = 'paid';
      return [{ affectedRows: 1 }];
    }],
    [/^SELECT id, email, display_name, role, event_tickets, potw_wins, created_at FROM users WHERE role = 'customer'/, () =>
      [tables.users.filter((u) => u.role === 'customer')]],
    [/^SELECT id, email, display_name, avatar_url, role, created_at FROM users WHERE id = \?/, ([id]) =>
      [tables.users.filter((u) => u.id === Number(id))]],
    [/^SELECT id, email, password_hash, google_id, display_name, avatar_url, role, created_at FROM users WHERE google_id = \?/, ([googleId]) =>
      [tables.users.filter((u) => u.google_id === googleId)]],
    [/^SELECT id, email, password_hash, google_id, display_name, avatar_url, role, created_at FROM users WHERE email = \?/, ([email]) =>
      [tables.users.filter((u) => u.email === email)]],
    [/^SELECT id, email, password_hash, display_name, avatar_url, role, created_at FROM users WHERE email = \?/, ([email]) =>
      [tables.users.filter((u) => u.email === email)]],
    [/^UPDATE users SET google_id = \?, display_name = COALESCE\(display_name, \?\), avatar_url = \? WHERE id = \?/, ([googleId, displayName, avatarUrl, id]) => {
      const user = tables.users.find((u) => u.id === Number(id));
      if (user) {
        user.google_id = googleId;
        if (!user.display_name) user.display_name = displayName;
        user.avatar_url = avatarUrl;
      }
      return [{ affectedRows: user ? 1 : 0 }];
    }],
    [/^INSERT INTO users \(email, password_hash, google_id, display_name, avatar_url, role\)/, ([email, googleId, displayName, avatarUrl]) => {
      const row = insert('users', {
        email,
        password_hash: null,
        google_id: googleId,
        display_name: displayName,
        avatar_url: avatarUrl,
        role: 'customer',
      });
      return [{ insertId: row.id }];
    }],
    [/^SELECT id, email, role, password_hash FROM users WHERE id = \?/, ([id]) =>
      [tables.users.filter((u) => u.id === Number(id))]],
    [/^UPDATE users SET last_login_at = NOW\(\) WHERE id = \?/, () => [{ affectedRows: 1 }]],
    [/^UPDATE users SET password_hash = \? WHERE id = \?/, ([hash, id]) => {
      tables.users.find((u) => u.id === Number(id)).password_hash = hash;
      return [{ affectedRows: 1 }];
    }],

    // ---- settings
    [/^SELECT setting_key, setting_value FROM app_settings/, () =>
      [[...tables.settings].map(([setting_key, setting_value]) => ({ setting_key, setting_value }))]],
    [/^INSERT INTO app_settings \(setting_key, setting_value\) SELECT \?, \? WHERE NOT EXISTS/, ([key, value]) => {
      if (!tables.settings.has(key)) tables.settings.set(key, value);
      return [{ affectedRows: 1 }];
    }],
    [/^INSERT INTO app_settings \(setting_key, setting_value\) VALUES \(\?, \?\) ON DUPLICATE KEY UPDATE/, ([key, value]) => {
      tables.settings.set(key, value);
      return [{ affectedRows: 1 }];
    }],

    // ---- events
    [/^SELECT COUNT\(\*\) AS count FROM events WHERE owner_id = \?/, ([ownerId]) =>
      [[{ count: tables.events.filter((e) => e.owner_id === ownerId).length }]]],
    [/^UPDATE events SET is_active = 0, completed_at = ends_at WHERE is_active = 1 AND ends_at IS NOT NULL AND ends_at <= \?/, ([now]) => {
      let affectedRows = 0;
      tables.events.forEach((event) => {
        if (event.is_active === 1 && event.ends_at && event.ends_at <= now) {
          event.is_active = 0;
          event.completed_at = event.ends_at;
          affectedRows += 1;
        }
      });
      return [{ affectedRows }];
    }],
    [/^INSERT INTO events \(owner_id, name, host_name, event_date, starts_at, ends_at, location, welcome_message, hashtags, default_strip_title, default_strip_look_json, strips_enabled, allowed_layouts, code\)/, (p) => {
      const [
        owner_id, name, host_name, event_date, starts_at, ends_at, location, welcome_message,
        hashtags, default_strip_title, default_strip_look_json, strips_enabled, allowed_layouts, code,
      ] = p;
      const row = insert('events', {
        owner_id, name, host_name, event_date, starts_at, ends_at, location, welcome_message,
        hashtags, default_strip_title, default_strip_look_json,
        strips_enabled, allowed_layouts, code, is_active: 1, completed_at: null,
      });
      return [{ insertId: row.id }];
    }],
    [/^UPDATE events SET name = \?, host_name = \?, event_date = \?, starts_at = \?, ends_at = \?, location = \?, welcome_message = \?, hashtags = \?, default_strip_title = \?, default_strip_look_json = \?, strips_enabled = \?, allowed_layouts = \?, is_active = \?, completed_at = \? WHERE id = \?/, (p) => {
      const [
        name, host_name, event_date, starts_at, ends_at, location, welcome_message, hashtags,
        default_strip_title, default_strip_look_json, strips_enabled, allowed_layouts, is_active, completed_at, id,
      ] = p;
      Object.assign(tables.events.find((e) => e.id === Number(id)), {
        name, host_name, event_date, starts_at, ends_at, location, welcome_message, hashtags,
        default_strip_title, default_strip_look_json, strips_enabled, allowed_layouts, is_active, completed_at,
      });
      return [{ affectedRows: 1 }];
    }],
    [/^SELECT e\.\*, COUNT\(s\.id\) AS strip_count FROM events e LEFT JOIN strips s ON s\.event_id = e\.id WHERE e\.owner_id = \?/, ([ownerId]) =>
      [tables.events.filter((e) => e.owner_id === ownerId).sort((a, b) => b.id - a.id).map(withCounts)]],
    [/^SELECT e\.\*, COUNT\(s\.id\) AS strip_count, COUNT\(DISTINCT s\.guest_key\) AS guest_count FROM events e LEFT JOIN strips s ON s\.event_id = e\.id WHERE e\.id = \? AND e\.owner_id = \?/, ([id, ownerId]) =>
      [tables.events.filter((e) => e.id === Number(id) && e.owner_id === ownerId).map(withCounts)]],
    [/^SELECT e\.\*, COUNT\(s\.id\) AS strip_count(?:, COUNT\(DISTINCT s\.guest_key\) AS guest_count)? FROM events e LEFT JOIN strips s ON s\.event_id = e\.id WHERE e\.id = \?/, ([id]) =>
      [tables.events.filter((e) => e.id === Number(id)).map(withCounts)]],
    [/^SELECT \* FROM events WHERE id = \? AND owner_id = \?/, ([id, ownerId]) =>
      [tables.events.filter((e) => e.id === Number(id) && e.owner_id === ownerId)]],
    [/^SELECT \* FROM events WHERE id = \?/, ([id]) => [tables.events.filter((e) => e.id === Number(id))]],
    [/^SELECT id(?:, name)?(?:, is_active)?(?:, starts_at)? FROM events WHERE id = \? AND owner_id = \?/, ([id, ownerId]) =>
      [tables.events.filter((e) => e.id === Number(id) && e.owner_id === ownerId)]],
    [/^SELECT owner_id(?:, is_active)?(?:, starts_at)? FROM events WHERE id = \?/, ([id]) =>
      [tables.events.filter((e) => e.id === Number(id))]],
    [/^SELECT id, name, host_name, event_date, starts_at, ends_at, location, welcome_message, hashtags, default_strip_title, default_strip_look_json, strips_enabled, allowed_layouts, code, is_active, created_at FROM events WHERE code = \?/, ([code]) =>
      [tables.events.filter((e) => e.code === code)]],
    [/^SELECT id, is_active, starts_at, allowed_layouts, default_strip_title, default_strip_look_json FROM events WHERE code = \?/, ([code]) =>
      [tables.events.filter((e) => e.code === code)]],
    [/^SELECT id, is_active, starts_at FROM events WHERE code = \?/, ([code]) => [tables.events.filter((e) => e.code === code)]],
    [/^SELECT id, name, starts_at, ends_at FROM events WHERE owner_id = \? AND is_active = 1 AND starts_at IS NOT NULL AND ends_at IS NOT NULL AND \(\? IS NULL OR id <> \?\) AND starts_at < \? AND ends_at > \?/, ([ownerId, excludeId, , endsAt, startsAt]) => {
      const rows = tables.events.filter((event) => {
        if (event.owner_id !== ownerId || event.is_active !== 1) return false;
        if (!event.starts_at || !event.ends_at) return false;
        if (excludeId != null && event.id === Number(excludeId)) return false;
        return event.starts_at < endsAt && event.ends_at > startsAt;
      });
      rows.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
      return [rows.slice(0, 1)];
    }],
    [/^DELETE FROM events WHERE id = \?/, ([id]) => {
      const before = tables.events.length;
      tables.events = tables.events.filter((e) => e.id !== Number(id));
      tables.strips = tables.strips.filter((s) => s.event_id !== Number(id)); // ON DELETE CASCADE
      return [{ affectedRows: before - tables.events.length }];
    }],

    // ---- strips
    [/^SELECT id, user_id, guest_key, event_id, title, image_url, layout_id, photo_urls, look_json, created_at FROM strips WHERE event_id = \? AND \(\? IS NULL OR id < \?\) ORDER BY id DESC LIMIT \?/, ([eventId, before, , limit]) =>
      [page(eventStrips(eventId), before, limit)]],
    [/^SELECT id, user_id, event_id, title, image_url, layout_id, spotlight_opt_in, spotlight_status, spotlight_details, created_at FROM strips WHERE user_id = \? AND event_id IS NULL AND \(\? IS NULL OR id < \?\) ORDER BY id DESC LIMIT \?/, ([userId, before, , limit]) =>
      [page(tables.strips.filter((s) => s.user_id === userId && s.event_id == null), before, limit)]],
    [/^SELECT id, user_id, event_id, title, image_url, layout_id, spotlight_opt_in, spotlight_details, created_at FROM strips WHERE user_id = \? AND event_id IS NULL AND \(\? IS NULL OR id < \?\) ORDER BY id DESC LIMIT \?/, ([userId, before, , limit]) =>
      [page(tables.strips.filter((s) => s.user_id === userId && s.event_id == null), before, limit)]],
    [/^SELECT s\.id, s\.user_id, s\.event_id, s\.title, s\.image_url, s\.created_at, u\.email AS user_email, e\.name AS event_name, e\.code AS event_code FROM strips s LEFT JOIN users u ON u\.id = s\.user_id LEFT JOIN events e ON e\.id = s\.event_id WHERE \(\? IS NULL OR s\.id < \?\) ORDER BY s\.id DESC LIMIT \?/, ([before, , limit]) =>
      [page(tables.strips, before, limit).map((s) => {
        const event = tables.events.find((e) => e.id === s.event_id);
        const user = tables.users.find((u) => u.id === s.user_id);
        return { ...s, user_email: user?.email ?? null, event_name: event?.name ?? null, event_code: event?.code ?? null };
      })]],
    [/^SELECT s\.id FROM strips s JOIN events e ON e\.id = s\.event_id WHERE s\.id = \? AND s\.event_id = \? AND e\.owner_id = \?/, ([stripId, eventId, ownerId]) =>
      [tables.strips.filter((s) =>
        s.id === Number(stripId) && s.event_id === Number(eventId) &&
        tables.events.some((e) => e.id === s.event_id && e.owner_id === ownerId))]],
    [/^SELECT id, title, image_url, photo_urls FROM strips WHERE event_id = \? ORDER BY id ASC/, ([eventId]) =>
      [eventStrips(eventId).sort((a, b) => a.id - b.id)]],
    [/^SELECT id, title, image_url FROM strips WHERE event_id = \? ORDER BY id ASC/, ([eventId]) =>
      [eventStrips(eventId).sort((a, b) => a.id - b.id)]],
    [/^SELECT DISTINCT e\.id FROM events e JOIN strips s ON s\.event_id = e\.id WHERE e\.is_active = 0/, () => {
      const ids = [...new Set(
        tables.strips
          .filter((strip) => tables.events.some((event) => event.id === strip.event_id && event.is_active === 0))
          .map((strip) => strip.event_id)
      )];
      return [ids.map((id) => ({ id }))];
    }],
    [/^SELECT id, image_url, photo_urls FROM strips WHERE event_id = \?/, ([eventId]) => [eventStrips(eventId)]],
    [/^SELECT id, image_url FROM strips WHERE event_id = \?/, ([eventId]) => [eventStrips(eventId)]],
    [/^DELETE FROM strips WHERE event_id = \?/, ([eventId]) => {
      const doomed = new Set(eventStrips(eventId).map((strip) => strip.id));
      const before = tables.strips.length;
      tables.strips = tables.strips.filter((strip) => strip.event_id !== Number(eventId));
      tables.picks = tables.picks.filter((pick) => !doomed.has(pick.strip_id));
      return [{ affectedRows: before - tables.strips.length }];
    }],
    [/^SELECT image_url, photo_urls FROM strips WHERE event_id = \?/, ([eventId]) => [eventStrips(eventId)]],
    [/^SELECT image_url FROM strips WHERE event_id = \?/, ([eventId]) => [eventStrips(eventId)]],
    [/^SELECT COUNT\(\*\) AS count FROM strips WHERE event_id = \? AND guest_key = \?/, ([eventId, guestKey]) =>
      [[{ count: eventStrips(eventId).filter((s) => s.guest_key === guestKey).length }]]],
    [/^SELECT COUNT\(\*\) AS count FROM strips WHERE event_id = \?/, ([eventId]) => [[{ count: eventStrips(eventId).length }]]],
    [/^SELECT COUNT\(\*\) AS count FROM strips$/, () => [[{ count: tables.strips.length }]]],
    [/^INSERT INTO strips \(user_id, guest_key, event_id, title, image_url, layout_id, photo_urls, look_json\) VALUES \(NULL, \?, \?, \?, \?, \?, \?, \?\)/, ([guest_key, event_id, title, image_url, layout_id, photo_urls, look_json]) =>
      [{ insertId: insert('strips', { user_id: null, guest_key, event_id, title, image_url, layout_id, photo_urls, look_json }).id }]],
    [/^SELECT \* FROM strips WHERE id = \? AND event_id = \? AND guest_key = \?/, ([id, eventId, guestKey]) =>
      [tables.strips.filter((s) => s.id === Number(id) && s.event_id === Number(eventId) && s.guest_key === guestKey)]],
    [/^SELECT \* FROM strips WHERE id = \? AND event_id = \?/, ([id, eventId]) =>
      [tables.strips.filter((s) => s.id === Number(id) && s.event_id === Number(eventId))]],
    [/^UPDATE strips SET look_json = \? WHERE event_id = \? AND id <> \?/, ([lookJson, eventId, skipId]) => {
      const matches = tables.strips.filter(
        (s) => s.event_id === Number(eventId) && s.id !== Number(skipId)
      );
      matches.forEach((strip) => {
        strip.look_json = lookJson;
      });
      return [{ affectedRows: matches.length }];
    }],
    [/^UPDATE strips SET look_json = \? WHERE event_id = \?/, ([lookJson, eventId]) => {
      const matches = tables.strips.filter((s) => s.event_id === Number(eventId));
      matches.forEach((strip) => {
        strip.look_json = lookJson;
      });
      return [{ affectedRows: matches.length }];
    }],
    [/^UPDATE strips SET image_url = COALESCE\(\?, image_url\) WHERE id = \?/, ([imageUrl, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip && imageUrl != null) strip.image_url = imageUrl;
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET image_url = COALESCE\(\?, image_url\), look_json = COALESCE\(\?, look_json\) WHERE id = \?/, ([imageUrl, lookJson, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        if (imageUrl != null) strip.image_url = imageUrl;
        if (lookJson != null) strip.look_json = lookJson;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^INSERT INTO strips \(user_id, event_id, title, image_url\) VALUES \(\?, NULL, \?, \?\)/, ([user_id, title, image_url]) =>
      [{ insertId: insert('strips', { user_id, guest_key: null, event_id: null, title, image_url }).id }]],
    [/^SELECT id FROM strips WHERE id = \? AND user_id = \? AND event_id IS NULL/, ([id, userId]) =>
      [tables.strips.filter((s) => s.id === Number(id) && s.user_id === userId && s.event_id == null)]],
    [/^SELECT id, image_url FROM strips WHERE user_id = \? AND event_id IS NULL AND id IN \([\s?,]+\)/, (params) => {
      const userId = params[0];
      const ids = new Set(params.slice(1).map(Number));
      return [tables.strips.filter((s) => s.user_id === userId && s.event_id == null && ids.has(s.id))];
    }],
    [/^SELECT id, image_url, photo_urls FROM strips WHERE id = \?/, ([id]) => [tables.strips.filter((s) => s.id === Number(id))]],
    [/^SELECT id, image_url FROM strips WHERE id = \?/, ([id]) => [tables.strips.filter((s) => s.id === Number(id))]],
    [/^SELECT \* FROM strips WHERE id = \?/, ([id]) => [tables.strips.filter((s) => s.id === Number(id))]],
    [/^DELETE FROM strips WHERE id = \?/, ([id]) => {
      const before = tables.strips.length;
      tables.strips = tables.strips.filter((s) => s.id !== Number(id));
      tables.picks = tables.picks.filter((pick) => pick.strip_id !== Number(id));
      tables.likes = tables.likes.filter((like) => like.strip_id !== Number(id));
      return [{ affectedRows: before - tables.strips.length }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = 0, spotlight_status = 'none', spotlight_week_start = NULL WHERE id = \?/, ([id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_opt_in = 0;
        strip.spotlight_status = 'none';
        strip.spotlight_week_start = null;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = 0, spotlight_status = 'rejected', spotlight_week_start = NULL WHERE id = \?/, ([id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_opt_in = 0;
        strip.spotlight_status = 'rejected';
        strip.spotlight_week_start = null;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = 0, spotlight_week_start = NULL WHERE id = \?/, ([id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_opt_in = 0;
        strip.spotlight_week_start = null;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = \? WHERE id = \?/, ([flag, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) strip.spotlight_opt_in = flag;
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = 1, spotlight_status = 'pending', spotlight_details = \?, spotlight_week_start = NULL WHERE id = \?/, ([details, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_opt_in = 1;
        strip.spotlight_status = 'pending';
        strip.spotlight_details = details;
        strip.spotlight_week_start = null;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_status = 'approved', spotlight_week_start = \? WHERE id = \?/, ([weekStart, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_status = 'approved';
        strip.spotlight_week_start = weekStart;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = \?, spotlight_details = \?, spotlight_week_start = \? WHERE id = \?/, ([flag, details, weekStart, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_opt_in = flag;
        strip.spotlight_details = details;
        strip.spotlight_week_start = weekStart;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = \?, spotlight_details = \? WHERE id = \?/, ([flag, details, id]) => {
      const strip = tables.strips.find((s) => s.id === Number(id));
      if (strip) {
        strip.spotlight_opt_in = flag;
        strip.spotlight_details = details;
      }
      return [{ affectedRows: strip ? 1 : 0 }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = 0, spotlight_status = 'none', spotlight_week_start = NULL WHERE event_id IS NULL AND spotlight_opt_in = 1 AND spotlight_status = 'approved' AND spotlight_week_start IS NOT NULL AND spotlight_week_start < \?/, ([weekKey]) => {
      let affectedRows = 0;
      tables.strips.forEach((strip) => {
        if (strip.event_id != null || !strip.spotlight_opt_in || strip.spotlight_status !== 'approved') return;
        if (strip.spotlight_week_start != null && String(strip.spotlight_week_start) < String(weekKey)) {
          strip.spotlight_opt_in = 0;
          strip.spotlight_status = 'none';
          strip.spotlight_week_start = null;
          affectedRows += 1;
        }
      });
      return [{ affectedRows }];
    }],
    [/^UPDATE strips SET spotlight_opt_in = 0, spotlight_week_start = NULL WHERE event_id IS NULL AND spotlight_opt_in = 1 AND \(spotlight_week_start IS NULL OR spotlight_week_start < \?\)/, ([weekKey]) => {
      let affectedRows = 0;
      tables.strips.forEach((strip) => {
        if (strip.event_id != null || !strip.spotlight_opt_in) return;
        if (strip.spotlight_week_start == null || String(strip.spotlight_week_start) < String(weekKey)) {
          strip.spotlight_opt_in = 0;
          strip.spotlight_week_start = null;
          affectedRows += 1;
        }
      });
      return [{ affectedRows }];
    }],
    [/^DELETE FROM spotlight_picks WHERE strip_id = \?/, ([stripId]) => {
      const before = tables.picks.length;
      tables.picks = tables.picks.filter((pick) => pick.strip_id !== Number(stripId));
      return [{ affectedRows: before - tables.picks.length }];
    }],
    [/^DELETE FROM spotlight_likes WHERE strip_id = \?$/, ([stripId]) => {
      const before = tables.likes.length;
      tables.likes = tables.likes.filter((like) => like.strip_id !== Number(stripId));
      return [{ affectedRows: before - tables.likes.length }];
    }],
    [/^DELETE FROM spotlight_likes WHERE user_id = \? AND strip_id = \? AND week_start = \?/, ([userId, stripId, weekStart]) => {
      const before = tables.likes.length;
      tables.likes = tables.likes.filter(
        (like) => !(like.user_id === Number(userId) && like.strip_id === Number(stripId) && String(like.week_start) === String(weekStart))
      );
      return [{ affectedRows: before - tables.likes.length }];
    }],
    [/^SELECT id FROM strips WHERE user_id = \? AND id <> \? AND event_id IS NULL AND spotlight_opt_in = 1 AND spotlight_status IN \('pending', 'approved'\) LIMIT 1/, ([userId, id]) =>
      [tables.strips.filter((s) => s.user_id === Number(userId) && s.id !== Number(id) && s.event_id == null && s.spotlight_opt_in && ['pending', 'approved'].includes(s.spotlight_status)).slice(0, 1)]],
    [/^SELECT id FROM strips WHERE user_id = \? AND id <> \? AND event_id IS NULL AND spotlight_opt_in = 1 LIMIT 1/, ([userId, id]) =>
      [tables.strips.filter((s) => s.user_id === Number(userId) && s.id !== Number(id) && s.event_id == null && s.spotlight_opt_in).slice(0, 1)]],
    [/^SELECT id FROM strips WHERE user_id = \? AND id <> \? AND event_id IS NULL AND spotlight_opt_in = 1/, ([userId, id]) =>
      [tables.strips.filter((s) => s.user_id === Number(userId) && s.id !== Number(id) && s.event_id == null && s.spotlight_opt_in)]],
    [/^SELECT id FROM strips WHERE id = \? AND spotlight_opt_in = 1 AND spotlight_status = 'approved' AND event_id IS NULL AND user_id IS NOT NULL AND spotlight_week_start = \?/, ([id, weekStart]) =>
      [tables.strips.filter((s) => s.id === Number(id) && s.spotlight_opt_in && s.spotlight_status === 'approved' && s.event_id == null && s.user_id && String(s.spotlight_week_start) === String(weekStart))]],
    [/^SELECT id FROM strips WHERE id = \? AND spotlight_opt_in = 1 AND event_id IS NULL AND user_id IS NOT NULL AND spotlight_week_start = \?/, ([id, weekStart]) =>
      [tables.strips.filter((s) => s.id === Number(id) && s.spotlight_opt_in && s.event_id == null && s.user_id && String(s.spotlight_week_start) === String(weekStart))]],
    [/^SELECT id, user_id, event_id, spotlight_opt_in, spotlight_status FROM strips WHERE id = \? LIMIT 1/, ([id]) =>
      [tables.strips.filter((s) => s.id === Number(id))]],
    [/^SELECT id FROM strips WHERE id = \? AND spotlight_opt_in = 1 AND event_id IS NULL AND user_id IS NOT NULL LIMIT 1/, ([id]) =>
      [tables.strips.filter((s) => s.id === Number(id) && s.spotlight_opt_in && s.event_id == null && s.user_id)]],
    [/^SELECT id FROM spotlight_likes WHERE user_id = \? AND strip_id = \? AND week_start = \?/, ([userId, stripId, weekStart]) =>
      [tables.likes.filter((like) => like.user_id === Number(userId) && like.strip_id === Number(stripId) && String(like.week_start) === String(weekStart))]],
    [/^INSERT INTO spotlight_likes \(user_id, strip_id, week_start\) VALUES \(\?, \?, \?\)/, ([user_id, strip_id, week_start]) => {
      const dup = tables.likes.find(
        (like) => like.user_id === Number(user_id) && like.strip_id === Number(strip_id) && String(like.week_start) === String(week_start)
      );
      if (dup) {
        const err = new Error('Duplicate');
        err.code = 'ER_DUP_ENTRY';
        throw err;
      }
      return [{ insertId: insert('likes', { user_id, strip_id, week_start }).id }];
    }],
    [/^SELECT COUNT\(\*\) AS count FROM spotlight_likes WHERE strip_id = \? AND week_start = \?/, ([stripId, weekStart]) =>
      [[{ count: tables.likes.filter((like) => like.strip_id === Number(stripId) && String(like.week_start) === String(weekStart)).length }]]],
    [/^SELECT strip_id FROM spotlight_likes WHERE user_id = \? AND week_start = \?/, ([userId, weekStart]) =>
      [tables.likes.filter((like) => like.user_id === Number(userId) && String(like.week_start) === String(weekStart))]],
    [/^SELECT id, strip_id, created_at FROM spotlight_picks WHERE slot = 'week' ORDER BY id DESC LIMIT 1/, () =>
      [[...tables.picks].filter((pick) => pick.slot === 'week').sort((a, b) => b.id - a.id).slice(0, 1)]],
    [/^UPDATE spotlight_picks SET created_at = \? WHERE id = \?/, ([createdAt, id]) => {
      const pick = tables.picks.find((row) => row.id === Number(id));
      if (pick) pick.created_at = createdAt;
      return [{ affectedRows: pick ? 1 : 0 }];
    }],
    [/^UPDATE spotlight_picks SET strip_id = \?, caption = NULL, created_at = \? WHERE id = \?/, ([stripId, createdAt, id]) => {
      const pick = tables.picks.find((row) => row.id === Number(id));
      if (pick) {
        pick.strip_id = Number(stripId);
        pick.caption = null;
        pick.created_at = createdAt;
      }
      return [{ affectedRows: pick ? 1 : 0 }];
    }],
    [/^INSERT INTO spotlight_picks \(strip_id, slot, caption, created_at\) VALUES \(\?, \?, NULL, \?\)/, ([strip_id, slot, created_at]) =>
      [{ insertId: insert('picks', { strip_id, slot, caption: null, created_at }).id }]],
    [/^DELETE FROM spotlight_picks WHERE slot = 'week' AND created_at <= DATE_SUB\(NOW\(\), INTERVAL 7 DAY\)/, () => {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const before = tables.picks.length;
      tables.picks = tables.picks.filter((pick) => {
        if (pick.slot !== 'week') return true;
        return new Date(pick.created_at).getTime() > cutoff;
      });
      return [{ affectedRows: before - tables.picks.length }];
    }],
    [/^DELETE FROM spotlight_picks WHERE slot = 'week'/, () => {
      const before = tables.picks.length;
      tables.picks = tables.picks.filter((pick) => pick.slot !== 'week');
      return [{ affectedRows: before - tables.picks.length }];
    }],
    [/^DELETE FROM spotlight_picks WHERE id = \?/, ([id]) => {
      const before = tables.picks.length;
      tables.picks = tables.picks.filter((pick) => pick.id !== Number(id));
      return [{ affectedRows: before - tables.picks.length }];
    }],
    [/^SELECT id, created_at FROM spotlight_picks WHERE slot = 'week' ORDER BY id DESC LIMIT 1/, () =>
      [[...tables.picks].filter((pick) => pick.slot === 'week').sort((a, b) => b.id - a.id).slice(0, 1)]],
    [/^SELECT id, slot, created_at FROM spotlight_picks WHERE id = \? LIMIT 1/, ([id]) =>
      [tables.picks.filter((pick) => pick.id === Number(id))]],
    [/^SELECT id FROM spotlight_picks WHERE slot = 'home' AND strip_id = \?/, ([stripId]) =>
      [tables.picks.filter((pick) => pick.slot === 'home' && pick.strip_id === Number(stripId))]],
    [/^SELECT COUNT\(\*\) AS count FROM spotlight_picks WHERE slot = 'home'/, () =>
      [[{ count: tables.picks.filter((pick) => pick.slot === 'home').length }]]],
    [/^SELECT id, user_id, event_id, spotlight_opt_in, spotlight_status FROM strips WHERE id = \?/, ([id]) =>
      [tables.strips.filter((s) => s.id === Number(id))]],
    [/^SELECT id, user_id, event_id, spotlight_opt_in FROM strips WHERE id = \?/, ([id]) =>
      [tables.strips.filter((s) => s.id === Number(id))]],
    [/^INSERT INTO spotlight_picks \(strip_id, slot, caption\) VALUES \(\?, \?, \?\)/, ([strip_id, slot, caption]) =>
      [{ insertId: insert('picks', { strip_id, slot, caption }).id }]],
    [/^SELECT s\.id, s\.title, s\.image_url, s\.spotlight_details, s\.created_at, u\.display_name, u\.email FROM strips s JOIN users u ON u\.id = s\.user_id WHERE s\.spotlight_opt_in = 1 AND s\.spotlight_status = 'pending' AND s\.event_id IS NULL AND s\.user_id IS NOT NULL ORDER BY s\.id ASC/, () =>
      [tables.strips
        .filter((s) => s.spotlight_opt_in && s.spotlight_status === 'pending' && s.event_id == null && s.user_id)
        .sort((a, b) => a.id - b.id)
        .map((s) => {
          const user = tables.users.find((u) => u.id === s.user_id);
          return { ...s, display_name: user?.display_name ?? null, email: user?.email ?? null };
        })]],
    [/^SELECT s\.id, s\.title, s\.image_url, s\.created_at, u\.display_name FROM strips s JOIN users u ON u\.id = s\.user_id WHERE s\.spotlight_opt_in = 1 AND s\.spotlight_status = 'approved' AND s\.event_id IS NULL AND s\.user_id IS NOT NULL ORDER BY s\.id DESC/, () =>
      [tables.strips
        .filter((s) => s.spotlight_opt_in && s.spotlight_status === 'approved' && s.event_id == null && s.user_id)
        .sort((a, b) => b.id - a.id)
        .map((s) => ({ ...s, display_name: tables.users.find((u) => u.id === s.user_id)?.display_name ?? null }))]],
    [/^SELECT s\.id, s\.title, s\.image_url, s\.created_at, u\.display_name FROM strips s JOIN users u ON u\.id = s\.user_id WHERE s\.spotlight_opt_in = 1 AND s\.event_id IS NULL AND s\.user_id IS NOT NULL ORDER BY s\.id DESC/, () =>
      [tables.strips
        .filter((s) => s.spotlight_opt_in && s.event_id == null && s.user_id)
        .sort((a, b) => b.id - a.id)
        .map((s) => ({ ...s, display_name: tables.users.find((u) => u.id === s.user_id)?.display_name ?? null }))]],
    [/^SELECT p\.id, p\.strip_id, p\.slot, p\.caption, p\.created_at, s\.title, u\.display_name FROM spotlight_picks p JOIN strips s ON s\.id = p\.strip_id JOIN users u ON u\.id = s\.user_id WHERE s\.spotlight_opt_in = 1 AND s\.spotlight_status = 'approved' AND s\.event_id IS NULL ORDER BY p\.id ASC/, () =>
      [tables.picks
        .filter((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          return strip && strip.spotlight_opt_in && strip.spotlight_status === 'approved' && strip.event_id == null && strip.user_id;
        })
        .sort((a, b) => a.id - b.id)
        .map((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          const user = tables.users.find((u) => u.id === strip.user_id);
          return { ...pick, title: strip.title, display_name: user?.display_name ?? null };
        })]],
    [/^SELECT p\.id, p\.strip_id, p\.slot, p\.caption, p\.created_at, s\.title, u\.display_name FROM spotlight_picks p JOIN strips s ON s\.id = p\.strip_id JOIN users u ON u\.id = s\.user_id WHERE s\.spotlight_opt_in = 1 AND s\.event_id IS NULL ORDER BY p\.id ASC/, () =>
      [tables.picks
        .filter((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          return strip && strip.spotlight_opt_in && strip.event_id == null && strip.user_id;
        })
        .sort((a, b) => a.id - b.id)
        .map((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          const user = tables.users.find((u) => u.id === strip.user_id);
          return { ...pick, title: strip.title, display_name: user?.display_name ?? null };
        })]],
    [/^SELECT p\.id AS pick_id, p\.slot, p\.caption, s\.id, s\.user_id, s\.title, s\.image_url, s\.layout_id, s\.photo_urls, s\.look_json, s\.spotlight_details, s\.created_at, u\.display_name FROM spotlight_picks p JOIN strips s ON s\.id = p\.strip_id JOIN users u ON u\.id = s\.user_id WHERE s\.event_id IS NULL AND s\.user_id IS NOT NULL AND s\.spotlight_status = 'approved' AND \(p\.slot = 'week' OR s\.spotlight_opt_in = 1\) ORDER BY p\.id ASC/, () =>
      [tables.picks
        .filter((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          return strip && strip.event_id == null && strip.user_id && strip.spotlight_status === 'approved' && (pick.slot === 'week' || strip.spotlight_opt_in);
        })
        .sort((a, b) => a.id - b.id)
        .map((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          const user = tables.users.find((u) => u.id === strip.user_id);
          return {
            pick_id: pick.id,
            slot: pick.slot,
            caption: pick.caption,
            id: strip.id,
            user_id: strip.user_id,
            title: strip.title,
            image_url: strip.image_url,
            layout_id: strip.layout_id,
            photo_urls: strip.photo_urls,
            look_json: strip.look_json,
            spotlight_details: strip.spotlight_details,
            created_at: strip.created_at,
            display_name: user?.display_name ?? null,
          };
        })]],
    [/^SELECT p\.id AS pick_id, p\.slot, p\.caption, s\.id, s\.user_id, s\.title, s\.image_url, s\.layout_id, s\.photo_urls, s\.look_json, s\.spotlight_details, s\.created_at, u\.display_name FROM spotlight_picks p JOIN strips s ON s\.id = p\.strip_id JOIN users u ON u\.id = s\.user_id WHERE s\.event_id IS NULL AND s\.user_id IS NOT NULL AND \(p\.slot = 'week' OR s\.spotlight_opt_in = 1\) ORDER BY p\.id ASC/, () =>
      [tables.picks
        .filter((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          return strip && strip.event_id == null && strip.user_id && (pick.slot === 'week' || strip.spotlight_opt_in);
        })
        .sort((a, b) => a.id - b.id)
        .map((pick) => {
          const strip = tables.strips.find((s) => s.id === pick.strip_id);
          const user = tables.users.find((u) => u.id === strip.user_id);
          return {
            pick_id: pick.id,
            slot: pick.slot,
            caption: pick.caption,
            id: strip.id,
            user_id: strip.user_id,
            title: strip.title,
            image_url: strip.image_url,
            layout_id: strip.layout_id,
            photo_urls: strip.photo_urls,
            look_json: strip.look_json,
            spotlight_details: strip.spotlight_details,
            created_at: strip.created_at,
            display_name: user?.display_name ?? null,
          };
        })]],
    [/^SELECT s\.id, s\.user_id, s\.title, s\.image_url, s\.layout_id, s\.photo_urls, s\.look_json, s\.spotlight_details, s\.created_at, u\.display_name, COUNT\(l\.id\) AS like_count FROM strips s JOIN users u ON u\.id = s\.user_id LEFT JOIN spotlight_likes l ON l\.strip_id = s\.id AND l\.week_start = \? WHERE s\.spotlight_opt_in = 1 AND s\.spotlight_status = 'approved' AND s\.event_id IS NULL AND s\.user_id IS NOT NULL AND s\.spotlight_week_start = \? GROUP BY/, ([weekStart, entryWeek]) =>
      [tables.strips
        .filter((s) => s.spotlight_opt_in && s.spotlight_status === 'approved' && s.event_id == null && s.user_id && String(s.spotlight_week_start) === String(entryWeek || weekStart))
        .map((s) => {
          const user = tables.users.find((u) => u.id === s.user_id);
          const like_count = tables.likes.filter(
            (like) => like.strip_id === s.id && String(like.week_start) === String(weekStart)
          ).length;
          return {
            ...s,
            display_name: user?.display_name ?? null,
            like_count,
          };
        })
        .sort((a, b) => b.like_count - a.like_count || b.id - a.id)]],
    [/^SELECT s\.id, s\.user_id, s\.title, s\.image_url, s\.layout_id, s\.photo_urls, s\.look_json, s\.spotlight_details, s\.created_at, u\.display_name, COUNT\(l\.id\) AS like_count FROM strips s JOIN users u ON u\.id = s\.user_id LEFT JOIN spotlight_likes l ON l\.strip_id = s\.id AND l\.week_start = \? WHERE s\.spotlight_opt_in = 1 AND s\.event_id IS NULL AND s\.user_id IS NOT NULL AND s\.spotlight_week_start = \? GROUP BY/, ([weekStart, entryWeek]) =>
      [tables.strips
        .filter((s) => s.spotlight_opt_in && s.event_id == null && s.user_id && String(s.spotlight_week_start) === String(entryWeek || weekStart))
        .map((s) => {
          const user = tables.users.find((u) => u.id === s.user_id);
          const like_count = tables.likes.filter(
            (like) => like.strip_id === s.id && String(like.week_start) === String(weekStart)
          ).length;
          return {
            ...s,
            display_name: user?.display_name ?? null,
            like_count,
          };
        })
        .sort((a, b) => b.like_count - a.like_count || b.id - a.id)]],
    [/^SELECT l\.strip_id AS id, COUNT\(\*\) AS likes, MIN\(l\.created_at\) AS first_like FROM spotlight_likes l INNER JOIN strips s ON s\.id = l\.strip_id WHERE l\.week_start = \? AND s\.event_id IS NULL AND s\.user_id IS NOT NULL AND s\.spotlight_opt_in = 1 AND s\.spotlight_status = 'approved' GROUP BY l\.strip_id ORDER BY likes DESC, first_like ASC, l\.strip_id ASC LIMIT 1/, ([weekStart]) => {
      const groups = new Map();
      tables.likes.forEach((like) => {
        if (String(like.week_start) !== String(weekStart)) return;
        const strip = tables.strips.find((s) => s.id === like.strip_id);
        if (!strip || strip.event_id != null || !strip.user_id) return;
        if (!strip.spotlight_opt_in || strip.spotlight_status !== 'approved') return;
        const cur = groups.get(like.strip_id) || { id: like.strip_id, likes: 0, first_like: like.created_at };
        cur.likes += 1;
        if (new Date(like.created_at) < new Date(cur.first_like)) cur.first_like = like.created_at;
        groups.set(like.strip_id, cur);
      });
      const ranked = [...groups.values()].sort((a, b) => {
        if (b.likes !== a.likes) return b.likes - a.likes;
        const ta = new Date(a.first_like).getTime();
        const tb = new Date(b.first_like).getTime();
        if (ta !== tb) return ta - tb;
        return a.id - b.id;
      });
      return [ranked.slice(0, 1)];
    }],
  ];

  async function query(sql, params = []) {
    const statement = sql.replace(/\s+/g, ' ').trim();
    const match = handlers.find(([pattern]) => pattern.test(statement));
    if (!match) {
      throw new Error(`fakeDb does not know this query: ${statement}`);
    }
    return match[1](params);
  }

  return {
    tables,
    query,
    addUser: (row) => insert('users', {
      display_name: null, avatar_url: null, password_hash: null, google_id: null, role: 'customer',
      event_tickets: 20, potw_wins: 0, ...row,
    }),
    addEvent: (row) =>
      insert('events', {
        host_name: null, event_date: null, starts_at: null, ends_at: null, location: null,
        welcome_message: null, hashtags: null, default_strip_title: null, default_strip_look_json: null,
        strips_enabled: 0, allowed_layouts: null,
        is_active: 1, completed_at: null,
        code: `code${ids.events + 1}`, ...row,
      }),
    addStrip: (row) => insert('strips', {
      user_id: null, guest_key: null, event_id: null, title: null, image_url: 'missing.png',
      layout_id: null, photo_urls: null, look_json: null,
      spotlight_opt_in: 0, spotlight_status: 'none', spotlight_details: null, spotlight_week_start: null, ...row,
    }),
    addLike: (row) => insert('likes', { created_at: new Date(), ...row }),
  };
}

/** Replaces the real pool's query with the fake one and returns the fake. */
function installFakeDb() {
  const fake = createFakeDb();
  db.pool.query = fake.query;
  return fake;
}

module.exports = { installFakeDb };
