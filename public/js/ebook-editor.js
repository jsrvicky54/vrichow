document.addEventListener('DOMContentLoaded', () => {
  const container = document.getElementById('onlyoffice-editor');
  if (!container) return;
  const saveState = document.getElementById('office-save-state');
  const downloadLink = document.getElementById('download-latest');
  const setSaveState = (message, state) => {
    if (!saveState) return;
    saveState.textContent = message;
    saveState.dataset.state = state;
  };
  const setDownloadEnabled = (enabled) => {
    if (!downloadLink) return;
    downloadLink.setAttribute('aria-disabled', String(!enabled));
    if (enabled) {
      downloadLink.classList.remove('disabled');
      downloadLink.removeAttribute('tabindex');
    } else {
      downloadLink.classList.add('disabled');
      downloadLink.setAttribute('tabindex', '-1');
    }
  };
  if (downloadLink) {
    downloadLink.addEventListener('click', (event) => {
      if (downloadLink.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });
  }
  const saveStatusUrl = saveState && saveState.dataset.saveStatusUrl;
  let initialSaveVersion = Number(saveState && saveState.dataset.savedVersion);
  let latestSaveVersion = initialSaveVersion;
  if (!window.DocsAPI) {
    setSaveState('The editor could not load. Check the ONLYOFFICE Docs URL and try again.', 'error');
    return;
  }
  try {
    const config = JSON.parse(container.dataset.editorConfig);
    let hasUnsavedEdits = false;
    let editorReportsSaved = false;
    let editorError = false;
    let librarySaveConfirmed = false;
    let pollAttempts = 0;
    let pollTimer = null;
    const scheduleSaveCheck = (delay) => {
      if (pollTimer || librarySaveConfirmed || !hasUnsavedEdits) return;
      pollTimer = window.setTimeout(() => {
        pollTimer = null;
        checkLibrarySave();
      }, delay);
    };
    const checkLibrarySave = async () => {
      if (!saveStatusUrl || !Number.isSafeInteger(initialSaveVersion) || initialSaveVersion < 0) {
        setSaveState('Unable to verify the department-library save. Do not leave until saving is confirmed.', 'error');
        return;
      }
      pollAttempts += 1;
      try {
        const response = await fetch(saveStatusUrl, {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`Save status request failed with HTTP ${response.status}`);
        const result = await response.json();
        if (!Number.isSafeInteger(result.saveVersion) || result.saveVersion < 0) {
          throw new Error('Save status response was invalid.');
        }
        latestSaveVersion = Math.max(latestSaveVersion, result.saveVersion);
        if (result.saveVersion > initialSaveVersion && editorReportsSaved) {
          librarySaveConfirmed = true;
          hasUnsavedEdits = false;
          setDownloadEnabled(true);
          setSaveState('Saved to the department library.', 'saved');
          return;
        }
        let message;
        if (editorError) {
          message = 'The editor reported an error. The department-library save is not confirmed.';
        } else if (editorReportsSaved) {
          message = pollAttempts < 15
            ? 'ONLYOFFICE saved your edits. Confirming the department-library save…'
            : 'Library save is still pending. Use Save in the editor and wait before downloading.';
        } else {
          message = pollAttempts < 15
            ? 'Unsaved edits — waiting for ONLYOFFICE to save.'
            : 'ONLYOFFICE has not confirmed the save. Use Save in the editor before downloading.';
        }
        setSaveState(message, editorError ? 'error' : 'pending');
      } catch (error) {
        console.error('Unable to confirm the Office document save:', error);
        setSaveState('Could not confirm the library save. Keep the editor open and retry before downloading.', 'error');
      }
      scheduleSaveCheck(pollAttempts < 15 ? 2000 : 10000);
    };
    config.events = Object.assign({}, config.events, {
      onDocumentReady: () => setSaveState('Ready — edit and save your document in ONLYOFFICE.', 'saved'),
      onDocumentStateChange: (event) => {
        if (event.data) {
          if (!hasUnsavedEdits) {
            initialSaveVersion = latestSaveVersion;
            librarySaveConfirmed = false;
            editorError = false;
            pollAttempts = 0;
          }
          hasUnsavedEdits = true;
          setDownloadEnabled(false);
          editorReportsSaved = false;
          scheduleSaveCheck(0);
          setSaveState('Unsaved edits — waiting for ONLYOFFICE to save.', 'pending');
        } else {
          editorReportsSaved = true;
          if (hasUnsavedEdits && !librarySaveConfirmed) {
            scheduleSaveCheck(0);
            setSaveState('ONLYOFFICE saved your edits. Confirming the department-library save…', 'pending');
          }
        }
      },
      onError: () => {
        editorError = true;
        if (hasUnsavedEdits) setDownloadEnabled(false);
        setSaveState('ONLYOFFICE reported an error. Verify the library save before leaving.', 'error');
      },
    });
    new window.DocsAPI.DocEditor(container.id, config);
  } catch (error) {
    console.error('Unable to start spreadsheet editor:', error);
    setSaveState('The editor could not start. Refresh the page or contact an administrator.', 'error');
  }
});
