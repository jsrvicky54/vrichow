const express = require('express');
const path = require('path');
const attendance = require('../services/attendance');
const ebooks = require('../services/ebooks');
const forms = require('../services/forms');
const time = require('../lib/time');
const onlyoffice = require('../lib/onlyoffice');
const { createEditorContext } = require('../lib/ebookEditor');
const sendEbookDownload = require('../lib/sendEbookDownload');
const { requireRole, requirePasswordChanged } = require('../middleware/auth');

const router = express.Router();

router.use(requireRole('staff'), requirePasswordChanged);

/** Wraps an action so friendly errors become a flash message. */
function action(fn) {
  return async (req, res, next) => {
    try {
      const text = await fn(req);
      req.session.flash = { type: 'success', text };
    } catch (err) {
      if (!err.isUserError) return next(err);
      req.session.flash = { type: 'error', text: err.message };
    }
    // Redirect after POST so a page refresh never repeats the action.
    res.redirect('/staff');
  };
}

router.get('/', async (req, res, next) => {
  try {
    const status = await attendance.getStatus(req.user.id);
    const today = await attendance.listForUser(req.user.id, time.dayRange(time.todayKey()));
    const todayMinutes = today.reduce((s, r) => s + (r.minutes || 0), 0);
    const ebookDocuments = await ebooks.listForDepartment(req.user.department);
    res.render('staff/home', {
      title: 'Sign in / Sign out',
      status,
      today,
      todayMinutes,
      ebookDocuments,
      editorAvailable: Boolean(onlyoffice.getSettings()),
      serverNow: Date.now(),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/forms', async (req, res, next) => {
  try {
    res.render('staff/forms', {
      title: 'My forms',
      templates: await forms.listForStaff(req.user.department, req.user.id),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/forms/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id >= 2147483647) return next();
    const template = await forms.findTemplate(id);
    if (
      !template ||
      !req.user.department ||
      template.department.trim().toLowerCase() !== req.user.department.trim().toLowerCase()
    ) return next();

    const submissions = await forms.listUserSubmissions(id, req.user.id);
    const submissionId = Number(req.query.submission);
    const submission = Number.isInteger(submissionId) && submissionId > 0
      ? submissions.find((item) => item.id === submissionId)
      : null;
    if (!template.active && !submission) return next();

    res.render('staff/form', {
      title: template.title,
      template,
      submissions,
      submission,
      values: submission ? submission.data : {},
      errors: {},
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/forms/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id >= 2147483647) return next();
    const template = await forms.findTemplate(id);
    if (
      !template ||
      !req.user.department ||
      template.department.trim().toLowerCase() !== req.user.department.trim().toLowerCase()
    ) return next();

    const submissionId = Number(req.body.submission_id);
    const submission = Number.isInteger(submissionId) && submissionId > 0
      ? await forms.findUserSubmission(submissionId, id, req.user.id)
      : null;
    if (req.body.submission_id && !submission) return next();
    if (!template.active && !submission) return next();

    const result = forms.validateAnswers(template.fields, req.body);
    const fail = async (errors, message) => {
      res.status(400).render('staff/form', {
        title: template.title,
        template,
        submissions: await forms.listUserSubmissions(id, req.user.id),
        submission,
        values: result.data,
        errors,
        error: message,
      });
    };
    if (Object.keys(result.errors).length) return fail(result.errors, 'Please check the highlighted fields.');

    const saved = await forms.saveSubmission({
      id: submission ? submission.id : null,
      templateId: id,
      userId: req.user.id,
      data: result.data,
    });
    if (!saved) return next();
    req.session.flash = { type: 'success', text: `${template.title} was saved.` };
    res.redirect(`/staff/forms/${id}?submission=${saved.id}`);
  } catch (err) {
    next(err);
  }
});

router.get('/ebooks/:id/edit', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id >= 2147483647) return next();
    const document = await ebooks.findById(id);
    if (
      !document ||
      !req.user.department ||
      document.department.trim().toLowerCase() !== req.user.department.trim().toLowerCase()
    ) return next();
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
      downloadUrl: `/staff/ebooks/${id}/download`,
      backUrl: '/staff',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/ebooks/:id/download', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id >= 2147483647) return next();
    const document = await ebooks.findById(id);
    if (
      !document ||
      !req.user.department ||
      document.department.trim().toLowerCase() !== req.user.department.trim().toLowerCase()
    ) return next();

    sendEbookDownload(res, document);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/sign-in',
  action(async (req) => {
    const entry = await attendance.signIn(req.user.id);
    return `You signed in at ${time.fmtTime(entry.sign_in_at)}.`;
  })
);

router.post(
  '/sign-out',
  action(async (req) => {
    const entry = await attendance.signOut(req.user.id);
    return `You signed out at ${time.fmtTime(entry.sign_out_at)}. Worked: ${time.fmtDuration(entry.minutes)}.`;
  })
);

router.post(
  '/missed-sign-out',
  action(async (req) => {
    const entry = await attendance.enterMissedSignOut(req.user.id, String(req.body.left_at || ''));
    return `Saved: you left at ${time.fmtTime(entry.sign_out_at)} on ${time.fmtDate(entry.sign_in_at)}. You can sign in now.`;
  })
);

router.get('/history', async (req, res, next) => {
  try {
    const month = time.isValidMonthKey(req.query.month) ? req.query.month : time.currentMonthKey();
    const rows = await attendance.listForUser(req.user.id, time.monthRange(month));
    const totalMinutes = rows.reduce((s, r) => s + (r.minutes || 0), 0);
    const days = new Set(rows.map((r) => r.date_key)).size;
    res.render('staff/history', {
      title: 'My history',
      month,
      monthLabel: time.monthLabel(month),
      prevMonth: time.shiftMonth(month, -1),
      nextMonth: month < time.currentMonthKey() ? time.shiftMonth(month, 1) : null,
      rows,
      totalMinutes,
      days,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
