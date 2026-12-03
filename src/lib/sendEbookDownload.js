function sendEbookDownload(res, document) {
  res.attachment(document.filename);
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  res.send(document.file_data);
}

module.exports = sendEbookDownload;
