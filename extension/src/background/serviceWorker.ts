import {
  isAuthorizedExtensionPageSender,
  isSafeRelativeDownloadPath,
} from './security';

/**
 * Service Worker MV3 strictement sans état en RAM (aucun timer long).
 * - Ouvre le Side Panel au clic sur l'icône (avec repli action.onClicked).
 * - N'accepte les messages sensibles QUE depuis une page interne de l'extension
 *   (jamais depuis un Content Script).
 */

interface OpenCleanerMessage {
  type: 'OPEN_CLEANER_TAB';
  hash?: string;
}

interface DownloadBlobFileMessage {
  type: 'DOWNLOAD_BLOB_FILE';
  blobUrl: unknown;
  filename: unknown;
}

type WorkerMessage = OpenCleanerMessage | DownloadBlobFileMessage;

function configureSidePanelBehavior(): void {
  const maybePromise = chrome.sidePanel?.setPanelBehavior?.({
    openPanelOnActionClick: true,
  });
  if (maybePromise && typeof maybePromise.catch === 'function') {
    maybePromise.catch(() => {
      // Repli automatique sur chrome.action.onClicked ci-dessous.
    });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

configureSidePanelBehavior();

// Fallback si setPanelBehavior n'est pas supporté par le navigateur Chromium
chrome.action.onClicked.addListener((tab) => {
  if (typeof tab.windowId === 'number' && chrome.sidePanel?.open) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
      void chrome.tabs.create({ url: chrome.runtime.getURL('cleaner.html') });
    });
    return;
  }
  void chrome.tabs.create({ url: chrome.runtime.getURL('cleaner.html') });
});

chrome.runtime.onMessage.addListener(
  (message: WorkerMessage, sender, sendResponse) => {
    const extensionOrigin = chrome.runtime.getURL('');
    if (!isAuthorizedExtensionPageSender(sender, chrome.runtime.id, extensionOrigin)) {
      sendResponse({ ok: false, error: 'Origine non autorisée.' });
      return false;
    }

    if (message?.type === 'OPEN_CLEANER_TAB') {
      const safeHash = message.hash === '#license' ? '#license' : '';
      const cleanerUrl = `${chrome.runtime.getURL('cleaner.html')}${safeHash}`;
      void chrome.tabs.create({ url: cleanerUrl });
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === 'DOWNLOAD_BLOB_FILE') {
      const { blobUrl, filename } = message;
      const expectedPrefix = `blob:${extensionOrigin}`;

      if (typeof blobUrl !== 'string' || !blobUrl.startsWith(expectedPrefix)) {
        sendResponse({
          ok: false,
          error: 'URL Blob hors origine de l’extension refusée.',
        });
        return false;
      }
      if (!isSafeRelativeDownloadPath(filename)) {
        sendResponse({ ok: false, error: 'Nom de fichier PDF invalide refusé.' });
        return false;
      }

      chrome.downloads.download(
        {
          url: blobUrl,
          filename,
          saveAs: false,
          conflictAction: 'uniquify',
        },
        (downloadId) => {
          if (chrome.runtime.lastError || typeof downloadId !== 'number') {
            sendResponse({
              ok: false,
              error:
                chrome.runtime.lastError?.message ??
                'Échec du téléchargement local.',
            });
            return;
          }
          sendResponse({ ok: true, downloadId });
        }
      );
      return true;
    }

    return false;
  }
);
