const express = require('express');
const db = require('../db');
const users = require('../services/users');
const attendance = require('../services/attendance');
const audit = require('../services/audit');
const ebooks = require('../services/ebooks');
const forms = require('../services/forms');
const passwordResetRequests = require('../services/passwordResetRequests');
const time = require('../lib/time');
const exporter = require('../lib/export');
const { generateTempPassword, validatePassword } = require('../lib/passwords');
const { requireRole, requirePasswordChanged } = require('../middleware/auth');
const onlyoffice = require('../lib/onlyoffice');
const { createEditorContext } = require('../lib/ebookEditor');
const sendEbookDownload = require('../lib/sendEbookDownload');
const path = require('path');

const router = express.Router();
router.use(requireRole('admin'), requirePasswordChanged);

function isValidEbookFile(file) {
  if (!file) return false;
  const extension = path.extname(file.originalname).toLowerCase();
  const data = file.buffer;
  if (extension === '.pdf') return data.subarray(0, 5).toString('ascii') === '%PDF-';
  if (extension === '.doc') return data.subarray(0, 8).equals(Buffer.from('D0CF11E0A1B11AE1', 'hex'));
  if (extension === '.docx') {
    return data.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  }
  if (extension === '.xlsx') {
    return data.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  }
  return false;
}

router.get('/ebooks', async (req, res, next) => {
  try {
    res.render('admin/ebooks', {
      title: 'Department E-Books',
      documents: await ebooks.listAll(),
      editorAvailable: Boolean(onlyoffice.getSettings()),
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/ebooks/:id/download', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next();
    const document = await ebooks.findById(id);
    if (!document) return next();
    sendEbookDownload(res, document);
  } catch (err) {
    next(err);
  }
});

router.get('/ebooks/:id/edit', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next();
    const document = await ebooks.findById(id);
    if (!document) return next();
    const extension = path.extname(document.filename).toLowerCase();
    if (!['.xlsx', '.docx'].includes(extension)) {
      return res.status(415).render('error', {
        title: 'Office document required',
        message: 'Only .xlsx workbooks and .docx documents can be edited online.',
      });
    }
    const settings = onlyoffice.getSettings();
    if (!settings) {
      return res.status(503).render('error', {
        title: 'Editor not configured',
        message: 'The spreadsheet editor is not configured yet. Contact the administrator.',
      });
    }

    const { editorConfig, docsApiUrl } = createEditorContext({
      document,
      req,
      user: req.user,
      settings,
    });
    res.render('staff/ebook-editor', {
      title: document.title,
      document,
      editorConfig,
      docsApiUrl,
      saveStatusUrl: `/admin/ebooks/${id}/save-status`,
      downloadUrl: `/admin/ebooks/${id}/download`,
      backUrl: '/admin/ebooks',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/ebooks/:id/save-status', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next();
    const document = await ebooks.getSaveStatus(id);
    if (!document) return next();
    res.json({ saveVersion: document.save_version });
  } catch (err) {
    next(err);
  }
});

router.post('/ebooks', async (req, res, next) => {
  const department = cleanText(req.body.department, 100);
  const title = cleanText(req.body.title, 150);
  const file = req.file;
  const fail = async (error) => res.status(400).render('admin/ebooks', {
    title: 'Department E-Books',
    documents: await ebooks.listAll(),
    editorAvailable: Boolean(onlyoffice.getSettings()),
    error,
  });

  try {
    if (!department) return fail('Enter a department name.');
    if (!title) return fail('Enter a title for this E-Book.');
    if (!isValidEbookFile(file)) return fail('Choose a valid .doc, .docx, .pdf, or .xlsx file.');

    const filename = path.basename(file.originalname.replace(/\\/g, '/'))
      .replace(/[\u0000-\u001f\u007f"]/g, '_')
      .slice(0, 200) || 'document';
    await ebooks.create({
      department,
      title,
      filename,
      content: file.buffer,
      uploadedBy: req.user.id,
    });
    req.session.flash = { type: 'success', text: `${title} was added to ${department}.` };
    res.redirect('/admin/ebooks');
  } catch (err) {
    next(err);
  }
});

const EMPTY_FORM_FIELD = { key: '', label: '', type: 'text', required: true, options: [] };

function renderTemplateForm(res, { form, error, isNew, status = 200 }) {
  res.status(status).render('admin/form-template', {
    title: isNew ? 'Create form template' : 'Edit form template',
    form,
    error,
    isNew,
    fieldTypes: forms.FIELD_TYPES,
  });
}

function editorFields(fields, fallback) {
  if (!Array.isArray(fields) || !fields.length) return fallback;
  return fields.slice(0, 50).map((field) => ({
    key: String(field.key || '').slice(0, 32),
    label: String(field.label || '').slice(0, 100),
    type: forms.FIELD_TYPES.includes(field.type) ? field.type : 'text',
    required: field.required === true,
    options: Array.isArray(field.options)
      ? field.options.map((option) => String(option).slice(0, 100))
      : String(field.options || '').slice(0, 3000),
  }));
}

function templateValues(body) {
  return {
    department: String(body.department || '').trim().replace(/\s+/g, ' ').slice(0, 100),
    title: String(body.title || '').trim().replace(/\s+/g, ' ').slice(0, 150),
    description: String(body.description || '').trim().slice(0, 1000),
  };
}

router.get('/forms', async (req, res, next) => {
  try {
    res.render('admin/forms', { title: 'Form templates', templates: await forms.listAll() });
  } catch (err) {
    next(err);
  }
});

router.get('/forms/new', (req, res) => {
  renderTemplateForm(res, {
    form: { department: '', title: '', description: '', fields: [EMPTY_FORM_FIELD] },
    error: null,
    isNew: true,
  });
});

router.post('/forms', async (req, res, next) => {
  const form = templateValues(req.body);
  let postedFields;
  try {
    postedFields = JSON.parse(String(req.body.fields || ''));
  } catch {
    postedFields = null;
  }
  const normalized = forms.normalizeFields(postedFields);
  form.fields = normalized.fields || editorFields(postedFields, [EMPTY_FORM_FIELD]);

  if (!form.department) {
    return renderTemplateForm(res, { form, error: 'Enter the department that can use this form.', isNew: true, status: 400 });
  }
  if (!form.title) {
    return renderTemplateForm(res, { form, error: 'Enter a title for this form.', isNew: true, status: 400 });
  }
  if (normalized.error) {
    return renderTemplateForm(res, { form, error: normalized.error, isNew: true, status: 400 });
  }

  try {
    await forms.createTemplate({ ...form, fields: normalized.fields, createdBy: req.user.id });
    req.session.flash = { type: 'success', text: `${form.title} is ready for ${form.department}.` };
    res.redirect('/admin/forms');
  } catch (err) {
    next(err);
  }
});

router.get('/forms/:id/edit', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const existing = id && await forms.findTemplate(id);
    if (!existing) return next();
    renderTemplateForm(res, { form: existing, error: null, isNew: false });
  } catch (err) {
    next(err);
  }
});

router.post('/forms/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const existing = id && await forms.findTemplate(id);
    if (!existing) return next();
    const form = { ...existing, ...templateValues(req.body) };
    let postedFields;
    try {
      postedFields = JSON.parse(String(req.body.fields || ''));
    } catch {
      postedFields = null;
    }
    const normalized = forms.normalizeFields(postedFields);
    form.fields = normalized.fields || editorFields(postedFields, existing.fields);

    if (!form.department) {
      return renderTemplateForm(res, { form, error: 'Enter the department that can use this form.', isNew: false, status: 400 });
    }
    if (!form.title) {
      return renderTemplateForm(res, { form, error: 'Enter a title for this form.', isNew: false, status: 400 });
    }
    if (normalized.error) {
      return renderTemplateForm(res, { form, error: normalized.error, isNew: false, status: 400 });
    }

    await forms.updateTemplate(id, { ...form, fields: normalized.fields });
    req.session.flash = { type: 'success', text: `Saved changes to ${form.title}.` };
    res.redirect('/admin/forms');
  } catch (err) {
    next(err);
  }
});

router.get('/forms/:id/submissions', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const template = id && await forms.findTemplate(id);
    if (!template) return next();
    res.render('admin/form-submissions', {
      title: `${template.title} submissions`,
      template,
      submissions: await forms.listSubmissions(id),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/forms/:id/status', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const template = id && await forms.findTemplate(id);
    if (!template) return next();
    const active = req.body.active === 'true';
    await forms.setActive(id, active);
    req.session.flash = {
      type: 'success',
      text: active ? `${template.title} is available to staff.` : `${template.title} is no longer available for new submissions.`,
    };
    res.redirect('/admin/forms');
  } catch (err) {
    next(err);
  }
});

const DISPLAY_LIMIT = 1000;
const MAX_RANGE_DAYS = 366;

function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null;
}

/** Reads month / date-range / person / department filters from the query string. */
function parseFilters(q) {
  const f = {
    mode: q.mode === 'range' ? 'range' : 'month',
    month: time.isValidMonthKey(q.month) ? q.month : time.currentMonthKey(),
    from: time.isValidDateKey(q.from) ? q.from : '',
    to: time.isValidDateKey(q.to) ? q.to : '',
    userId: parseId(q.user),
    department: typeof q.department === 'string' ? q.department.trim().slice(0, 100) : '',
    error: null,
  };

  if (f.mode === 'range') {
    if (!f.from || !f.to) {
      f.error = 'Please choose both a start and an end date. Showing the selected month instead.';
      f.mode = 'month';
    } else {
      if (f.from > f.to) [f.from, f.to] = [f.to, f.from];
      const days = (Date.parse(f.to) - Date.parse(f.from)) / 86400000 + 1;
      if (days > MAX_RANGE_DAYS) {
        f.error = `Date range is limited to ${MAX_RANGE_DAYS} days. Showing the selected month instead.`;
        f.mode = 'month';
      }
    }
  }

  if (f.mode === 'range') {
    f.range = time.dateSpan(f.from, f.to);
    f.label = `${time.fmtDate(time.dayRange(f.from).start)} – ${time.fmtDate(time.dayRange(f.to).start)}`;
    f.fileLabel = `${f.from}_to_${f.to}`;
  } else {
    f.range = time.monthRange(f.month);
    f.label = time.monthLabel(f.month);
    f.fileLabel = f.month;
  }
  if (f.department) f.label += ` · ${f.department}`;

  const qs = new URLSearchParams({ mode: f.mode });
  if (f.mode === 'range') {
    qs.set('from', f.from);
    qs.set('to', f.to);
  } else qs.set('month', f.month);
  if (f.userId) qs.set('user', String(f.userId));
  if (f.department) qs.set('department', f.department);
  f.queryString = qs.toString();
  return f;
}

function userSnapshot(u) {
  return { id: u.id, staff_id: u.staff_id, name: u.name, department: u.department, role: u.role, active: u.active };
}

function cleanText(v, max) {
  return String(v || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

const STAFF_ID_RE = /^[A-Za-z0-9._-]{1,50}$/;

// ------------------------------------------------------------------ Dashboard

router.get('/', async (req, res, next) => {
  try {
    const today = time.todayKey();
    const open = await attendance.currentlyIn();
    const inNow = open.filter((r) => r.date_key === today);
    const forgot = open.filter((r) => r.date_key < today);
    const summary = await attendance.dailySummary(today);
    res.render('admin/dashboard', { title: 'Dashboard', inNow, forgot, summary });
  } catch (err) {
    next(err);
  }
});

// ----------------------------------------------------------- Staff management

router.get('/staff', async (req, res, next) => {
  try {
    res.render('admin/staff', {
      title: 'Staff',
      people: await users.list(),
      resetRequests: await passwordResetRequests.listPending(),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/staff/new', async (req, res, next) => {
  try {
    res.render('admin/staff-form', {
      title: 'Add staff member',
      person: { staff_id: '', name: '', department: '', role: 'staff' },
      departments: await users.departments(),
      error: null,
      isNew: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/staff', async (req, res, next) => {
  const person = {
    staff_id: cleanText(req.body.staff_id, 50),
    name: cleanText(req.body.name, 150),
    department: cleanText(req.body.department, 100),
    role: req.body.role === 'admin' ? 'admin' : 'staff',
  };
  const typedPassword = String(req.body.password || '');

  try {
    const fail = async (error) =>
      res.status(400).render('admin/staff-form', {
        title: 'Add staff member', person, departments: await users.departments(), error, isNew: true,
      });

    if (!STAFF_ID_RE.test(person.staff_id)) return fail('Staff ID may only use letters, numbers, dot, dash and underscore.');
    if (!person.name) return fail('Please enter the full name.');
    if (await users.staffIdExists(person.staff_id)) return fail(`Staff ID "${person.staff_id}" is already in use.`);
    if (typedPassword) {
      const problem = validatePassword(typedPassword);
      if (problem) return fail(problem);
    }

    const password = typedPassword || generateTempPassword();
    const created = await db.withTransaction(async (client) => {
      const u = await users.create(client, { ...person, staffId: person.staff_id, password });
      await audit.record(client, { adminId: req.user.id, action: 'user.create', newValue: userSnapshot(u) });
      return u;
    });

    res.render('admin/password-shown', {
      title: 'Account created',
      heading: 'Account created',
      person: created,
      password,
      generated: !typedPassword,
    });
  } catch (err) {
    if (err.code === '23505') {
      req.session.flash = { type: 'error', text: 'That Staff ID is already in use.' };
      return res.redirect('/admin/staff/new');
    }
    next(err);
  }
});

router.get('/staff/:id/edit', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const person = id && (await users.findById(id));
    if (!person) return next();
    res.render('admin/staff-form', {
      title: 'Edit staff member', person, departments: await users.departments(), error: null, isNew: false,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/staff/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const existing = id && (await users.findById(id));
    if (!existing) return next();

    const person = {
      ...existing,
      staff_id: cleanText(req.body.staff_id, 50),
      name: cleanText(req.body.name, 150),
      department: cleanText(req.body.department, 100),
    };
    const fail = async (error) =>
      res.status(400).render('admin/staff-form', {
        title: 'Edit staff member', person, departments: await users.departments(), error, isNew: false,
      });

    if (!STAFF_ID_RE.test(person.staff_id)) return fail('Staff ID may only use letters, numbers, dot, dash and underscore.');
    if (!person.name) return fail('Please enter the full name.');
    if (await users.staffIdExists(person.staff_id, id)) return fail(`Staff ID "${person.staff_id}" is already in use.`);

    await db.withTransaction(async (client) => {
      const updated = await users.update(client, id, {
        staffId: person.staff_id, name: person.name, department: person.department,
      });
      await audit.record(client, {
        adminId: req.user.id, action: 'user.update', oldValue: userSnapshot(existing), newValue: userSnapshot(updated),
      });
    });
    req.session.flash = { type: 'success', text: `Saved changes for ${person.name}.` };
    res.redirect('/admin/staff');
  } catch (err) {
    next(err);
  }
});

async function setActive(req, res, next, active) {
  try {
    const id = parseId(req.params.id);
    const existing = id && (await users.findById(id));
    if (!existing) return next();
    if (existing.id === req.user.id) {
      req.session.flash = { type: 'error', text: 'You cannot deactivate your own account.' };
      return res.redirect('/admin/staff');
    }
    await db.withTransaction(async (client) => {
      const updated = await users.setActive(client, id, active);
      await audit.record(client, {
        adminId: req.user.id,
        action: active ? 'user.activate' : 'user.deactivate',
        oldValue: userSnapshot(existing),
        newValue: userSnapshot(updated),
      });
    });
    req.session.flash = {
      type: 'success',
      text: active ? `${existing.name} can log in again.` : `${existing.name} has been deactivated and can no longer log in.`,
    };
    res.redirect('/admin/staff');
  } catch (err) {
    next(err);
  }
}

router.post('/staff/:id/deactivate', (req, res, next) => setActive(req, res, next, false));
router.post('/staff/:id/activate', (req, res, next) => setActive(req, res, next, true));

router.post('/password-reset-requests/:id/reset', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next();
    const password = generateTempPassword();
    const result = await db.withTransaction(async (client) => {
      const request = await passwordResetRequests.findPendingForUpdate(client, id);
      if (!request) return { missing: true };
      if (request.role !== 'staff' || !request.active) return { inactive: true };

      const person = {
        id: request.user_id,
        staff_id: request.staff_id,
        name: request.name,
        department: request.department,
        role: request.role,
        active: request.active,
      };
      await users.setPassword(client, request.user_id, password, { temporary: true });
      await audit.record(client, {
        adminId: req.user.id,
        action: 'user.reset_password',
        newValue: userSnapshot(person),
      });
      if (!(await passwordResetRequests.resolve(client, id, req.user.id))) {
        throw new Error('Password-help request could not be resolved.');
      }
      return { person };
    });

    if (result.missing) {
      req.session.flash = { type: 'error', text: 'That password-help request has already been handled.' };
      return res.redirect('/admin/staff');
    }
    if (result.inactive) {
      req.session.flash = { type: 'error', text: 'This account is inactive and cannot be reset from a request.' };
      return res.redirect('/admin/staff');
    }
    res.render('admin/password-shown', {
      title: 'Password reset',
      heading: 'Password reset',
      person: result.person,
      password,
      generated: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/password-reset-requests/:id/dismiss', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next();
    const dismissed = await db.withTransaction(async (client) => {
      const request = await passwordResetRequests.findPendingForUpdate(client, id);
      if (!request) return false;
      const person = {
        id: request.user_id,
        staff_id: request.staff_id,
        name: request.name,
        department: request.department,
        role: request.role,
        active: request.active,
      };
      if (!(await passwordResetRequests.resolve(client, id, req.user.id))) {
        throw new Error('Password-help request could not be resolved.');
      }
      await audit.record(client, {
        adminId: req.user.id,
        action: 'password_reset_request.dismiss',
        newValue: userSnapshot(person),
      });
      return true;
    });
    req.session.flash = dismissed
      ? { type: 'success', text: 'Password-help request dismissed.' }
      : { type: 'error', text: 'That password-help request has already been handled.' };
    res.redirect('/admin/staff');
  } catch (err) {
    next(err);
  }
});

router.post('/staff/:id/reset-password', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const person = id && (await users.findById(id));
    if (!person) return next();
    if (person.id === req.user.id) {
      req.session.flash = { type: 'error', text: 'To change your own password, use "Change password".' };
      return res.redirect('/admin/staff');
    }
    const password = generateTempPassword();
    await db.withTransaction(async (client) => {
      await users.setPassword(client, id, password, { temporary: true });
      // The password itself is never written to the audit log.
      await audit.record(client, { adminId: req.user.id, action: 'user.reset_password', newValue: userSnapshot(person) });
    });
    res.render('admin/password-shown', {
      title: 'Password reset', heading: 'Password reset', person, password, generated: true,
    });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------- Attendance records

router.get('/records', async (req, res, next) => {
  try {
    const filters = parseFilters(req.query);
    const { rows, truncated } = await attendance.search({
      start: filters.range.start, end: filters.range.end, userId: filters.userId,
      department: filters.department, limit: DISPLAY_LIMIT,
    });
    const totalMinutes = rows.reduce((s, r) => s + (r.minutes || 0), 0);
    res.render('admin/records', {
      title: 'Attendance records',
      filters,
      rows,
      truncated,
      displayLimit: DISPLAY_LIMIT,
      totalMinutes,
      staff: await users.listStaff(),
      departments: await users.staffDepartments(),
    });
  } catch (err) {
    next(err);
  }
});

async function exportRows(req) {
  const filters = parseFilters(req.query);
  const { rows } = await attendance.search({
    start: filters.range.start, end: filters.range.end,
    userId: filters.userId, department: filters.department,
  });
  rows.reverse(); // oldest first in files
  let who = 'all-staff';
  if (filters.userId) {
    const u = await users.findById(filters.userId);
    if (u) who = u.staff_id.replace(/[^A-Za-z0-9._-]/g, '');
  }
  const department = filters.department
    ? `_${filters.department.replace(/[^A-Za-z0-9._-]/g, '')}`
    : '';
  return { rows, filters, base: `attendance_${who}${department}_${filters.fileLabel}` };
}

router.get('/records/export.csv', async (req, res, next) => {
  try {
    const { rows, base } = await exportRows(req);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${base}.csv"`);
    res.send(exporter.toCsv(rows));
  } catch (err) {
    next(err);
  }
});

router.get('/records/export.xlsx', async (req, res, next) => {
  try {
    const { rows, filters, base } = await exportRows(req);
    const buf = await exporter.toXlsx(rows, { title: `Attendance – ${filters.label}` });
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="${base}.xlsx"`);
    res.send(Buffer.from(buf));
  } catch (err) {
    next(err);
  }
});

function renderEdit(res, entry, history, error, form, back) {
  res.status(error ? 400 : 200).render('admin/record-edit', {
    title: 'Correct entry', entry, history, error, back,
    form: form || {
      in_date: time.dateKey(entry.sign_in_at),
      in_time: time.timeValue(entry.sign_in_at),
      out_date: entry.sign_out_at ? time.dateKey(entry.sign_out_at) : '',
      out_time: entry.sign_out_at ? time.timeValue(entry.sign_out_at) : '',
      note: entry.note || '',
    },
  });
}

/** Only allow going back to the records list (never an arbitrary URL). */
function safeBack(value) {
  const v = String(value || '');
  return v.startsWith('/admin/records?') || v === '/admin/records' ? v : '/admin/records';
}

router.get('/records/:id/edit', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const entry = id && (await attendance.findById(id));
    if (!entry) return next();
    renderEdit(res, entry, await audit.list({ attendanceId: id }), null, null, safeBack(req.query.back));
  } catch (err) {
    next(err);
  }
});

router.post('/records/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  const back = safeBack(req.body.back);
  const form = {
    in_date: String(req.body.in_date || ''),
    in_time: String(req.body.in_time || ''),
    out_date: String(req.body.out_date || ''),
    out_time: String(req.body.out_time || ''),
    note: String(req.body.note || '').trim().slice(0, 500),
  };
  try {
    const entry = id && (await attendance.findById(id));
    if (!entry) return next();
    const fail = async (msg) => renderEdit(res, entry, await audit.list({ attendanceId: id }), msg, form, back);

    const signInAt = time.localToDate(form.in_date, form.in_time);
    if (!signInAt) return fail('Please enter a valid sign-in date and time.');
    let signOutAt = null;
    if (form.out_time || form.out_date) {
      signOutAt = time.localToDate(form.out_date || form.in_date, form.out_time);
      if (!signOutAt) return fail('Please enter a valid sign-out date and time, or leave both empty.');
    }

    try {
      await attendance.adminUpdate(id, { signInAt, signOutAt, note: form.note }, req.user.id);
    } catch (err) {
      if (err.isUserError) return fail(err.message);
      if (err.code === '23505') return fail('This person already has another entry without a sign-out time.');
      throw err;
    }
    req.session.flash = { type: 'success', text: `Entry for ${entry.name} updated. The change is recorded in the audit log.` };
    res.redirect(back);
  } catch (err) {
    next(err);
  }
});

router.post('/records/:id/delete', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next();
    try {
      const deleted = await attendance.adminDelete(id, req.user.id);
      req.session.flash = {
        type: 'success',
        text: `Deleted the entry for ${deleted.name} on ${time.fmtDate(deleted.sign_in_at)}. This is recorded in the audit log.`,
      };
    } catch (err) {
      if (!err.isUserError) throw err;
      req.session.flash = { type: 'error', text: err.message };
    }
    res.redirect(safeBack(req.body.back));
  } catch (err) {
    next(err);
  }
});

// -------------------------------------------------------------- Daily summary

router.get('/summary', async (req, res, next) => {
  try {
    const day = time.isValidDateKey(req.query.date) ? req.query.date : time.todayKey();
    const summary = await attendance.dailySummary(day);
    res.render('admin/summary', {
      title: 'Daily summary',
      day,
      dayLabel: time.fmtDate(time.dayRange(day).start),
      isToday: day === time.todayKey(),
      summary,
    });
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------------ Audit log

router.get('/audit', async (req, res, next) => {
  try {
    const PAGE = 100;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const [entries, total] = await Promise.all([audit.list({ limit: PAGE, offset: (page - 1) * PAGE }), audit.count()]);
    res.render('admin/audit', {
      title: 'Audit log', entries, page, pages: Math.max(1, Math.ceil(total / PAGE)), total,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
