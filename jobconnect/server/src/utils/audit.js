import { query } from '../db.js';

export async function audit(db, actorId, action, entityType, entityId, details = {}) {
  await (db || { query }).query(
    'INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)',
    [actorId, action, entityType, entityId, JSON.stringify(details)],
  );
}

export async function notify(db, userId, type, title, message, entityType = null, entityId = null) {
  await (db || { query }).query(
    'INSERT INTO notifications(user_id, type, title, message, related_entity_type, related_entity_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [userId, type, title, message, entityType, entityId],
  );
}
