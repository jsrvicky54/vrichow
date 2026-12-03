const crypto = require('crypto');
const db = require('../db');

const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select', 'checkbox'];
const KEY_RE = /^[a-f0-9]{16}$/;

function normalizeFields(fields) {
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > 50) {
    return { error: 'Add between 1 and 50 form fields.' };
  }

  const keys = new Set();
  const normalized = [];
  for (const field of fields) {
    const label = String(field.label || '').trim().slice(0, 100);
    const type = String(field.type || '');
    if (!label) return { error: 'Every field needs a label.' };
    if (!FIELD_TYPES.includes(type)) return { error: 'Choose a valid field type.' };

    let key = KEY_RE.test(String(field.key || '')) ? String(field.key) : crypto.randomBytes(8).toString('hex');
    while (keys.has(key)) key = crypto.randomBytes(8).toString('hex');
    keys.add(key);

    let options = [];
    if (type === 'select') {
      options = String(field.options || '')
        .split(/\r?\n/)
        .map((option) => option.trim().slice(0, 100))
        .filter(Boolean);
      if (!options.length || options.length > 30) {
        return { error: `Add between 1 and 30 options for "${label}".` };
      }
    }

    normalized.push({
      key,
      label,
      type,
      required: field.required === true,
      options,
    });
  }
  return { fields: normalized };
}

function validateAnswers(fields, body) {
  const data = {};
  const errors = {};

  for (const field of fields) {
    const raw = body[`field_${field.key}`];
    if (field.type === 'checkbox') {
      const checked = raw === 'true';
      if (field.required && !checked) errors[field.key] = 'Please check this box.';
      data[field.key] = checked;
      continue;
    }

    const value = String(raw || '').trim();
    if (!value) {
      if (field.required) errors[field.key] = 'This field is required.';
      data[field.key] = '';
      continue;
    }
    data[field.key] = value;
    if (value.length > 5000) {
      errors[field.key] = 'Keep this answer under 5,000 characters.';
      continue;
    }
    if (field.type === 'number' && !Number.isFinite(Number(value))) {
      errors[field.key] = 'Enter a valid number.';
    } else if (field.type === 'date') {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!match) {
        errors[field.key] = 'Enter a valid date.';
      } else {
        const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
        if (
          date.getUTCFullYear() !== Number(match[1]) ||
          date.getUTCMonth() !== Number(match[2]) - 1 ||
          date.getUTCDate() !== Number(match[3])
        ) errors[field.key] = 'Enter a valid date.';
      }
    } else if (field.type === 'select' && !field.options.includes(value)) {
      errors[field.key] = 'Choose one of the listed options.';
    }
  }

  return { data, errors };
}

async function listForStaff(department, userId) {
  if (!department) return [];
  const { rows } = await db.query(
    `SELECT t.id, t.department, t.title, t.description, t.fields, t.updated_at,
            COUNT(s.id)::INTEGER AS submission_count, MAX(s.updated_at) AS last_submitted
       FROM form_templates t
       LEFT JOIN form_submissions s ON s.template_id = t.id AND s.user_id = $2
      WHERE t.active
        AND LOWER(BTRIM(t.department)) = LOWER(BTRIM($1))
      GROUP BY t.id
      ORDER BY t.title`,
    [department, userId]
  );
  return rows;
}

async function listAll() {
  const { rows } = await db.query(
    `SELECT t.id, t.department, t.title, t.description, t.fields, t.active, t.updated_at,
            COUNT(s.id)::INTEGER AS submission_count
       FROM form_templates t
       LEFT JOIN form_submissions s ON s.template_id = t.id
      GROUP BY t.id
      ORDER BY t.department, t.title`
  );
  return rows;
}

async function findTemplate(id) {
  const { rows } = await db.query('SELECT * FROM form_templates WHERE id = $1', [id]);
  return rows[0] || null;
}

async function createTemplate({ department, title, description, fields, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO form_templates (department, title, description, fields, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [department, title, description, JSON.stringify(fields), createdBy]
  );
  return rows[0];
}

async function updateTemplate(id, { department, title, description, fields }) {
  const result = await db.query(
    `UPDATE form_templates
        SET department = $1, title = $2, description = $3, fields = $4, updated_at = now()
      WHERE id = $5`,
    [department, title, description, JSON.stringify(fields), id]
  );
  if (result.rowCount !== 1) throw new Error(`Form template ${id} was not found while saving.`);
}

async function setActive(id, active) {
  const result = await db.query(
    'UPDATE form_templates SET active = $1, updated_at = now() WHERE id = $2',
    [active, id]
  );
  if (result.rowCount !== 1) return false;
  return true;
}

async function listUserSubmissions(templateId, userId) {
  const { rows } = await db.query(
    `SELECT id, data, created_at, updated_at
       FROM form_submissions
      WHERE template_id = $1 AND user_id = $2
      ORDER BY updated_at DESC`,
    [templateId, userId]
  );
  return rows;
}

async function findUserSubmission(id, templateId, userId) {
  const { rows } = await db.query(
    `SELECT id, data, created_at, updated_at
       FROM form_submissions
      WHERE id = $1 AND template_id = $2 AND user_id = $3`,
    [id, templateId, userId]
  );
  return rows[0] || null;
}

async function saveSubmission({ id, templateId, userId, data }) {
  if (id) {
    const result = await db.query(
      `UPDATE form_submissions SET data = $1, updated_at = now()
        WHERE id = $2 AND template_id = $3 AND user_id = $4
        RETURNING id`,
      [JSON.stringify(data), id, templateId, userId]
    );
    return result.rows[0] || null;
  }

  const { rows } = await db.query(
    `INSERT INTO form_submissions (template_id, user_id, data)
     VALUES ($1, $2, $3) RETURNING id`,
    [templateId, userId, JSON.stringify(data)]
  );
  return rows[0];
}

async function listSubmissions(templateId) {
  const { rows } = await db.query(
    `SELECT s.id, s.data, s.created_at, s.updated_at, u.name, u.staff_id, u.department
       FROM form_submissions s
       JOIN users u ON u.id = s.user_id
      WHERE s.template_id = $1
      ORDER BY s.updated_at DESC`,
    [templateId]
  );
  return rows;
}

module.exports = {
  FIELD_TYPES,
  normalizeFields,
  validateAnswers,
  listForStaff,
  listAll,
  findTemplate,
  createTemplate,
  updateTemplate,
  setActive,
  listUserSubmissions,
  findUserSubmission,
  saveSubmission,
  listSubmissions,
};
