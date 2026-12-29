// Android-only sideload APK updater UI bridge.
// Strictly inactive (hidden UI, zero network requests) on Web/PWA, Apple PWA, Windows .exe, and Linux .AppImage.

const APK_UPDATE_LAST_AUTO_CHECK_KEY = 'filmsammlung_apk_update_last_check_ms';
const APK_UPDATE_AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

let apkUpdaterState = {
    status: 'idle',
    errorCode: '',
    errorDetail: '',
    progress: 0,
    installedVersionCode: 0,
    installedVersionName: '',
    canRequestPackageInstalls: true,
    hasVerifiedApk: false,
    candidate: null
};
let apkUpdaterBannerDismissedKey = '';

function hasAndroidUpdateBridge() {
    return typeof window !== 'undefined'
        && !!window.AndroidUpdateBridge
        && typeof window.AndroidUpdateBridge.getAppVersionInfo === 'function'
        && typeof window.AndroidUpdateBridge.checkForUpdates === 'function';
}

function formatApkBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function getApkUpdateErrorMessage(errorCode, detail) {
    const tr = typeof t === 'function' ? t : (k, fb) => fb || k;
    switch (String(errorCode || '')) {
        case 'checksum_mismatch':
            return tr('apk_update_err_checksum', 'SHA-256-Prüfsumme stimmt nicht überein. Installation wurde blockiert.');
        case 'signature_mismatch':
            return tr('apk_update_err_signature', 'Signatur passt nicht zum installierten Keystore. Update wurde blockiert, um lokale Daten zu schützen.');
        case 'missing_checksum':
            return tr('apk_update_err_missing_checksum', 'Release enthält keine gültige SHA-256-Prüfsumme. Installation wurde verweigert.');
        case 'missing_version_code':
        case 'missing_apk_url':
        case 'missing_metadata':
            return tr('apk_update_err_missing_metadata', 'Update-Metadaten sind unvollständig (versionCode / APK / SHA-256 erforderlich).');
        case 'invalid_url':
            return tr('apk_update_err_invalid_url', 'Update-URL ist nicht zulässig (nur vertrauenswürdige HTTPS-Quellen).');
        case 'package_mismatch':
            return tr('apk_update_err_package', 'Paketname stimmt nicht mit com.filmsammlung.chvklm überein.');
        case 'invalid_archive':
            return tr('apk_update_err_archive', 'Heruntergeladene APK-Datei ist ungültig oder beschädigt.');
        case 'download_too_large':
            return tr('apk_update_err_too_large', 'APK-Datei überschreitet das Sicherheitslimit.');
        case 'no_installer':
            return tr('apk_update_err_no_installer', 'Auf diesem Gerät wurde kein APK-Installer gefunden.');
        case 'rate_limited':
            return tr('apk_update_err_rate_limit', 'GitHub-Ratenlimit erreicht. Bitte später erneut versuchen.');
        case 'offline':
            return tr('apk_update_err_offline', 'Keine Internetverbindung. Bitte später erneut versuchen.');
        default: {
            const base = tr('apk_update_err_network', 'Update-Prüfung oder Download fehlgeschlagen. Bitte später erneut versuchen.');
            return detail ? `${base} (${detail})` : base;
        }
    }
}

function renderApkUpdaterUI() {
    const settingsBlock = document.getElementById('apk-update-settings-block');
    const banner = document.getElementById('apk-update-banner');

    if (!hasAndroidUpdateBridge()) {
        if (settingsBlock) {
            settingsBlock.style.display = 'none';
            settingsBlock.hidden = true;
        }
        if (banner) {
            banner.style.display = 'none';
            banner.hidden = true;
        }
        return;
    }

    const tr = typeof t === 'function' ? t : (k, fb, vars) => {
        let s = fb || k;
        if (vars && typeof vars === 'object') {
            Object.entries(vars).forEach(([key, val]) => {
                s = s.replaceAll(`{${key}}`, String(val));
            });
        }
        return s;
    };

    if (settingsBlock) {
        settingsBlock.style.display = '';
        settingsBlock.hidden = false;
    }

    const versionEl = document.getElementById('apk-update-current-version');
    if (versionEl && apkUpdaterState.installedVersionCode > 0) {
        versionEl.textContent = tr(
            'apk_update_current_version',
            'Installierte Version: v{versionName} (Build {versionCode})',
            {
                versionName: apkUpdaterState.installedVersionName || '?',
                versionCode: apkUpdaterState.installedVersionCode
            }
        );
    }

    const autoCheck = document.getElementById('apk-update-auto-check');
    if (autoCheck && typeof settings === 'object' && settings) {
        autoCheck.checked = settings.apkUpdateAutoCheck === true;
    }

    const status = apkUpdaterState.status || 'idle';
    const cand = apkUpdaterState.candidate || null;
    const progress = Math.max(0, Math.min(100, Number(apkUpdaterState.progress) || 0));
    const busy = status === 'checking' || status === 'downloading' || status === 'verifying';

    let statusText = '';
    if (status === 'checking') {
        statusText = tr('apk_update_status_checking', 'Suche nach neuen APK-Releases …');
    } else if (status === 'up_to_date') {
        statusText = tr('apk_update_status_up_to_date', 'Du nutzt bereits die neueste Version.');
    } else if (status === 'available' && cand) {
        const sizeLabel = formatApkBytes(cand.sizeBytes);
        statusText = sizeLabel
            ? tr('apk_update_status_available_size', 'Update verfügbar: v{versionName} (Build {versionCode}, {size})', {
                versionName: cand.versionName || '?',
                versionCode: cand.versionCode || '?',
                size: sizeLabel
            })
            : tr('apk_update_status_available', 'Update verfügbar: v{versionName} (Build {versionCode})', {
                versionName: cand.versionName || '?',
                versionCode: cand.versionCode || '?'
            });
    } else if (status === 'downloading') {
        statusText = tr('apk_update_status_downloading', 'Lade APK herunter ({progress}%) …', { progress });
    } else if (status === 'verifying') {
        statusText = tr('apk_update_status_verifying', 'Prüfe SHA-256-Prüfsumme und Signatur …');
    } else if (status === 'permission_required') {
        statusText = tr('apk_update_status_permission', 'Bitte erlaube «Unbekannte Apps installieren» für Filmsammlung, um das Update zu starten.');
    } else if (status === 'ready_to_install' && cand) {
        statusText = tr('apk_update_status_ready', 'Geprüftes Update v{versionName} (Build {versionCode}) ist bereit zur Installation.', {
            versionName: cand.versionName || '?',
            versionCode: cand.versionCode || '?'
        });
    } else if (status === 'error') {
        statusText = getApkUpdateErrorMessage(apkUpdaterState.errorCode, apkUpdaterState.errorDetail);
    } else {
        statusText = tr('apk_update_status_idle', 'Manuelle Prüfung oder Opt-in-Prüfung beim Start (offline-freundlich).');
    }

    const settingsStatus = document.getElementById('apk-update-settings-status');
    if (settingsStatus) {
        settingsStatus.textContent = statusText;
        settingsStatus.dataset.status = status;
    }

    const checkBtn = document.getElementById('btn-check-apk-update');
    if (checkBtn) checkBtn.disabled = busy;

    const dlBtn = document.getElementById('btn-download-apk-update');
    if (dlBtn) {
        dlBtn.style.display = status === 'available' ? '' : 'none';
        dlBtn.disabled = busy;
    }

    const installBtn = document.getElementById('btn-install-apk-update');
    if (installBtn) {
        installBtn.style.display = (status === 'ready_to_install' || status === 'permission_required') ? '' : 'none';
        installBtn.textContent = status === 'permission_required'
            ? tr('apk_update_btn_grant_permission', 'Berechtigung öffnen')
            : tr('apk_update_btn_install', 'Update installieren');
        installBtn.onclick = status === 'permission_required'
            ? () => openApkUnknownSourcesSettings()
            : () => installApkUpdate();
    }

    const clearBtn = document.getElementById('btn-clear-apk-update');
    if (clearBtn) {
        clearBtn.style.display = (apkUpdaterState.hasVerifiedApk || status === 'error') ? '' : 'none';
    }

    const settingsProgress = document.getElementById('apk-update-settings-progress');
    const settingsProgressFill = document.getElementById('apk-update-settings-progress-fill');
    if (settingsProgress && settingsProgressFill) {
        const showProg = status === 'downloading' || status === 'verifying';
        settingsProgress.style.display = showProg ? '' : 'none';
        settingsProgressFill.style.width = `${status === 'verifying' ? 100 : progress}%`;
    }

    if (!banner) return;
    const bannerKey = `${status}:${cand ? cand.versionCode : 0}:${apkUpdaterState.errorCode || ''}`;
    const shouldShowBanner = (
        status === 'available'
        || status === 'downloading'
        || status === 'verifying'
        || status === 'permission_required'
        || status === 'ready_to_install'
        || status === 'error'
    ) && apkUpdaterBannerDismissedKey !== bannerKey;

    if (!shouldShowBanner) {
        banner.style.display = 'none';
        banner.hidden = true;
        return;
    }

    banner.hidden = false;
    banner.style.display = '';
    banner.dataset.status = status;

    const bannerText = document.getElementById('apk-update-banner-text');
    if (bannerText) bannerText.textContent = statusText;

    const bannerProgress = document.getElementById('apk-update-banner-progress');
    const bannerProgressFill = document.getElementById('apk-update-banner-progress-fill');
    if (bannerProgress && bannerProgressFill) {
        const showProg = status === 'downloading' || status === 'verifying';
        bannerProgress.style.display = showProg ? '' : 'none';
        bannerProgressFill.style.width = `${status === 'verifying' ? 100 : progress}%`;
    }

    const bannerAction = document.getElementById('apk-update-banner-action');
    if (bannerAction) {
        if (status === 'available') {
            bannerAction.style.display = '';
            bannerAction.textContent = tr('apk_update_btn_download', 'Herunterladen & prüfen');
            bannerAction.onclick = () => downloadApkUpdate();
        } else if (status === 'ready_to_install') {
            bannerAction.style.display = '';
            bannerAction.textContent = tr('apk_update_btn_install', 'Update installieren');
            bannerAction.onclick = () => installApkUpdate();
        } else if (status === 'permission_required') {
            bannerAction.style.display = '';
            bannerAction.textContent = tr('apk_update_btn_grant_permission', 'Berechtigung öffnen');
            bannerAction.onclick = () => openApkUnknownSourcesSettings();
        } else if (status === 'error') {
            bannerAction.style.display = '';
            bannerAction.textContent = tr('apk_update_btn_retry', 'Erneut prüfen');
            bannerAction.onclick = () => checkForApkUpdates(true);
        } else {
            bannerAction.style.display = 'none';
            bannerAction.onclick = null;
        }
    }

    const bannerDismiss = document.getElementById('apk-update-banner-dismiss');
    if (bannerDismiss) {
        bannerDismiss.onclick = () => {
            apkUpdaterBannerDismissedKey = bannerKey;
            banner.style.display = 'none';
            banner.hidden = true;
        };
    }
}

function onAndroidApkUpdateState(rawJson) {
    try {
        const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
        if (parsed && typeof parsed === 'object') {
            apkUpdaterState = {
                ...apkUpdaterState,
                ...parsed,
                candidate: parsed.candidate && typeof parsed.candidate === 'object' ? parsed.candidate : null
            };
            if (parsed.status === 'available' || parsed.status === 'ready_to_install' || parsed.status === 'permission_required') {
                apkUpdaterBannerDismissedKey = '';
            }
        }
    } catch (e) {
        console.warn('Konnte APK-Update-Status nicht parsen:', e);
    }
    renderApkUpdaterUI();
}

function checkForApkUpdates(isManual) {
    if (!hasAndroidUpdateBridge()) return;
    if (isManual) apkUpdaterBannerDismissedKey = '';
    try {
        localStorage.setItem(APK_UPDATE_LAST_AUTO_CHECK_KEY, String(Date.now()));
    } catch (_) {}
    try {
        window.AndroidUpdateBridge.checkForUpdates('');
    } catch (e) {
        apkUpdaterState = {
            ...apkUpdaterState,
            status: 'error',
            errorCode: 'network_error',
            errorDetail: String(e && e.message ? e.message : e)
        };
        renderApkUpdaterUI();
    }
}

function downloadApkUpdate() {
    if (!hasAndroidUpdateBridge()) return;
    apkUpdaterBannerDismissedKey = '';
    try {
        window.AndroidUpdateBridge.downloadAndVerify();
    } catch (e) {
        apkUpdaterState = { ...apkUpdaterState, status: 'error', errorCode: 'network_error' };
        renderApkUpdaterUI();
    }
}

function installApkUpdate() {
    if (!hasAndroidUpdateBridge()) return;
    try {
        window.AndroidUpdateBridge.installVerifiedApk();
    } catch (e) {
        apkUpdaterState = { ...apkUpdaterState, status: 'error', errorCode: 'no_installer' };
        renderApkUpdaterUI();
    }
}

function openApkUnknownSourcesSettings() {
    if (!hasAndroidUpdateBridge() || typeof window.AndroidUpdateBridge.openUnknownSourcesSettings !== 'function') return;
    try {
        window.AndroidUpdateBridge.openUnknownSourcesSettings();
    } catch (_) {}
}

function clearCachedApkUpdate() {
    if (!hasAndroidUpdateBridge() || typeof window.AndroidUpdateBridge.clearCachedUpdate !== 'function') return;
    try {
        window.AndroidUpdateBridge.clearCachedUpdate();
    } catch (_) {}
}

function initApkUpdater() {
    if (!hasAndroidUpdateBridge()) {
        renderApkUpdaterUI();
        return;
    }

    try {
        const info = JSON.parse(window.AndroidUpdateBridge.getAppVersionInfo() || '{}');
        apkUpdaterState.installedVersionCode = Number(info.versionCode) || 0;
        apkUpdaterState.installedVersionName = String(info.versionName || '');
        apkUpdaterState.canRequestPackageInstalls = Boolean(info.canRequestPackageInstalls);
    } catch (_) {}

    try {
        const existing = JSON.parse(window.AndroidUpdateBridge.getState() || '{}');
        if (existing && typeof existing === 'object' && existing.status) {
            apkUpdaterState = { ...apkUpdaterState, ...existing };
        }
    } catch (_) {}

    document.addEventListener('filmsammlung:langchange', () => renderApkUpdaterUI());
    renderApkUpdaterUI();

    const optIn = typeof settings === 'object' && settings && settings.apkUpdateAutoCheck === true;
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (optIn && online) {
        let lastCheck = 0;
        try {
            lastCheck = Number(localStorage.getItem(APK_UPDATE_LAST_AUTO_CHECK_KEY) || '0');
        } catch (_) {}
        if (!lastCheck || (Date.now() - lastCheck) >= APK_UPDATE_AUTO_CHECK_INTERVAL_MS) {
            setTimeout(() => checkForApkUpdates(false), 1800);
        }
    }
}

window.hasAndroidUpdateBridge = hasAndroidUpdateBridge;
window.onAndroidApkUpdateState = onAndroidApkUpdateState;
window.checkForApkUpdates = checkForApkUpdates;
window.downloadApkUpdate = downloadApkUpdate;
window.installApkUpdate = installApkUpdate;
window.openApkUnknownSourcesSettings = openApkUnknownSourcesSettings;
window.clearCachedApkUpdate = clearCachedApkUpdate;
window.renderApkUpdaterUI = renderApkUpdaterUI;
window.initApkUpdater = initApkUpdater;
