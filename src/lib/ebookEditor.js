const crypto = require('crypto');
const path = require('path');
const onlyoffice = require('./onlyoffice');

function createEditorContext({ document, req, user, settings }) {
  const extension = path.extname(document.filename).toLowerCase();
  const key = `ebook-${document.id}-${crypto.createHash('sha256').update(document.file_data).digest('hex').slice(0, 32)}`;
  const baseUrl = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const fileToken = onlyoffice.signToken(
    { scope: 'file', id: document.id, exp: Math.floor(Date.now() / 1000) + 300 },
    settings.secret
  );
  const callbackToken = onlyoffice.signToken(
    { scope: 'callback', id: document.id, key, exp: Math.floor(Date.now() / 1000) + 86400 },
    settings.secret
  );
  const fileUrl = new URL(`/onlyoffice/file/${document.id}`, baseUrl);
  fileUrl.searchParams.set('token', fileToken);
  const callbackUrl = new URL(`/onlyoffice/callback/${document.id}`, baseUrl);
  callbackUrl.searchParams.set('token', callbackToken);
  const editorConfig = {
    documentType: extension === '.xlsx' ? 'cell' : 'word',
    document: {
      fileType: extension.slice(1),
      key,
      title: document.title,
      url: fileUrl.href,
      permissions: { edit: true, download: false, print: false },
    },
    editorConfig: {
      mode: 'edit',
      callbackUrl: callbackUrl.href,
      user: { id: String(user.id), name: user.name },
      customization: { autosave: true, forcesave: true },
    },
  };
  editorConfig.token = onlyoffice.signToken(editorConfig, settings.secret);

  return {
    editorConfig,
    docsApiUrl: `${settings.docsUrl}/web-apps/apps/api/documents/api.js`,
  };
}

module.exports = { createEditorContext };
