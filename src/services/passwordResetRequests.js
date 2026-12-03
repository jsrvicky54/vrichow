const db = require('../db');

async function createForStaffId(staffId) {
  const { rows } = await db.query(
    `INSERT INTO password_reset_requests (user_id)
     SELECT id
       FROM users
      WHERE LOWER(staff_id) = LOWER($1)
        AND role = 'staff'
        AND active
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [staffId]
  );
  return rows[0] || null;
}

async function listPending() {
  const { rows } = await db.query(
    `SELECT r.id, r.requested_at, u.id AS user_id, u.staff_id, u.name,
            u.department, u.role, u.active
       FROM password_reset_requests r
       JOIN users u ON u.id = r.user_id
      WHERE r.resolved_at IS NULL
      ORDER BY r.requested_at, r.id`
  );
  return rows;
}

async function findPendingForUpdate(client, id) {
  const { rows } = await client.query(
    `SELECT r.id, u.id AS user_id, u.staff_id, u.name, u.department,
            u.role, u.active
       FROM password_reset_requests r
       JOIN users u ON u.id = r.user_id
      WHERE r.id = $1 AND r.resolved_at IS NULL
      FOR UPDATE OF r, u`,
    [id]
  );
  return rows[0] || null;
}

async function resolve(client, id, adminId) {
  const result = await client.query(
    `UPDATE password_reset_requests
        SET resolved_at = now(), resolved_by = $2
      WHERE id = $1 AND resolved_at IS NULL`,
    [id, adminId]
  );
  return result.rowCount === 1;
}

module.exports = { createForStaffId, listPending, findPendingForUpdate, resolve };
