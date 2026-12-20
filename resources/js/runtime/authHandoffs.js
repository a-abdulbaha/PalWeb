import {App as CapacitorApp} from '@capacitor/app';
import {Browser} from '@capacitor/browser';
import {isNativeApp} from '../utils/nativeAuthToken.js';
import {
    clearNativeDiscordContext,
    getNativeDiscordContext,
    getNativeSessionVersion,
    nativeAuthExpiredEvent,
    storeNativeAuthToken,
} from '../http.js';
import {useNotificationStore} from '../stores/NotificationStore.js';
import {useNavigationStore} from '../stores/NavigationStore.js';
import {useUserStore} from '../stores/UserStore.js';

const trustedOrigins = new Set(['https://palweb.app']);

for (const configuredUrl of [import.meta.env.VITE_WEB_APP_URL, import.meta.env.VITE_API_BASE_URL]) {
    if (!configuredUrl) {
        continue;
    }

    try {
        const origin = new URL(configuredUrl).origin;
        if (origin.startsWith('https://')) {
            trustedOrigins.add(origin);
        }
    } catch {
        // Ignore invalid optional URLs; the configured production host remains trusted.
    }
}

function parseTrustedHttpsUrl(rawUrl) {
    if (!rawUrl) {
        return null;
    }

    try {
        const url = new URL(rawUrl);

        return url.protocol === 'https:' && trustedOrigins.has(url.origin)
            ? url
            : null;
    } catch {
        return null;
    }
}

function notify(pinia, i18n, key, type = 'success') {
    useNotificationStore(pinia).addNotification({
        message: i18n.global.t(key),
        type,
    });
}

function isPasswordResetUrl(url) {
    return /^\/reset-password\/[^/]+\/?$/.test(url.pathname);
}

function isEmailVerificationUrl(url) {
    return /^\/api\/email\/verification\/\d+\/[a-f\d]{40}$/i.test(url.pathname)
        && url.searchParams.has('expires')
        && url.searchParams.has('signature');
}

function isDiscordCompletionUrl(url) {
    return url.pathname === '/auth/discord/complete';
}

export function initializeAuthHandoffs({pinia, router, httpReady, i18n, onDiscordAuthenticated}) {
    const handledDiscordHandoffs = new Set();
    const processingDiscordHandoffs = new Set();
    const pendingNativeActions = new Map();

    const isTemporaryConnectivityFailure = error => !error?.response
        || error.response.status === 408
        || error.response.status === 429
        || error.response.status >= 500;
    const retainNativeAction = (url, expiresAt = Date.now() + 10 * 60_000) => {
        pendingNativeActions.set(url.href, {url: url.href, expiresAt});
    };

    const handleNativeDiscordCompletion = async (completionParams, handoff, context) => {
        await Browser.close().catch(() => {});

        let outcome = completionParams.get('outcome');

        if (handoff && (!context || context.sessionVersion !== getNativeSessionVersion())) {
            outcome = 'failed';
            console.warn('Discord completion ignored because its initiating session is no longer active.');
        } else if (handoff) {
            try {
                await httpReady;
                const {data} = await axios.post('/api/auth/discord/native/complete', {handoff});
                if (!data.token || !data.user?.id) throw new Error('Incomplete Discord authentication response');
                if (!await storeNativeAuthToken(data.token, context.sessionVersion)) {
                    outcome = 'failed';
                    console.warn('Discord completion was not applied because the native account changed.');
                } else {
                    const store = useUserStore(pinia);
                    store.setUser(data.user);
                    onDiscordAuthenticated(store.user);
                    outcome = data.outcome;
                }
            } catch (error) {
                if (isTemporaryConnectivityFailure(error)) {
                    retainNativeAction(new URL(`https://palweb.app/auth/discord/complete#${completionParams.toString()}`), Date.now() + 3 * 60_000);
                    console.warn('Discord completion is pending connectivity recovery:', error?.code ?? error?.message);
                    return false;
                }
                outcome = error?.response?.data?.outcome || 'failed';
                console.error('Failed to finish native Discord authentication:', error?.response?.status ?? error?.message);
            }
        }

        const discordOutcomeMessages = {
            linked: ['oauth.discord.link-success', 'success'],
            'signed-in': ['oauth.discord.signed-in', 'success'],
            cancelled: ['oauth.discord.link-canceled', 'warning'],
            'no-account': ['oauth.discord.no-linked-account', 'warning'],
            'email-unverified': ['oauth.discord.email-unverified', 'warning'],
            'account-conflict': ['oauth.discord.email-conflict', 'warning'],
            'already-linked': ['oauth.discord.already-linked', 'info'],
            'invalid-state': ['oauth.discord.invalid-state', 'error'],
            failed: ['oauth.discord.auth-failed', 'error'],
        };
        const notification = discordOutcomeMessages[outcome] || discordOutcomeMessages.failed;
        notify(pinia, i18n, notification[0], notification[1]);

        const navigation = useNavigationStore(pinia);
        if (handoff && outcome !== 'signed-in') navigation.takeDestination({discord: true});
        const destination = outcome === 'signed-in' ? navigation.takeDestination({discord: true}) : null;
        if (outcome === 'signed-in') navigation.showSignIn = false;
        await router.replace(destination ?? {name: 'homepage'});
        return true;
    };

    const handlePasswordResetUrl = async (url) => {
        if (!isPasswordResetUrl(url)) {
            return;
        }

        await router.isReady();
        await router.replace({
            path: url.pathname.replace(/\/$/, ''),
            query: Object.fromEntries(url.searchParams),
        });
    };

    const handleEmailVerificationUrl = async (url) => {
        if (!isEmailVerificationUrl(url)) {
            return true;
        }

        await httpReady;
        const store = useUserStore(pinia);
        const accountId = url.pathname.split('/')[4];
        // Let the startup request finish before replacing its snapshot.
        await store.fetchCurrentUser().catch(() => {});
        const previous = store.user;
        let outcome;
        let status;
        try {
            const {data} = await axios.get(url.href);
            outcome = data?.outcome;
        } catch (error) {
            status = error.response?.status;
            console.warn('Email verification request failed:', status ?? error.code);
            if (isTemporaryConnectivityFailure(error)) return false;
        }

        // Verification can be committed even if the response never arrives.
        let refreshed;
        try {
            const {data} = await axios.get('/api/auth/user', {headers: {'Cache-Control': 'no-cache'}});
            refreshed = data.user;
            if (store.user === previous) {
                store.setUser(refreshed || null);
            }
        } catch (error) {
            console.warn('Unable to refresh verification state:', error.response?.status ?? error.code);
            if (isTemporaryConnectivityFailure(error)) return false;
            if (store.user === previous && String(previous?.id) === accountId
                && ['verified', 'already_verified'].includes(outcome)) {
                store.setUser({...previous, is_verified: true});
            }
        }

        const rejected = status === 403 || status === 404;
        if (!outcome && !rejected && String(refreshed?.id) === accountId && refreshed.is_verified) {
            outcome = String(previous?.id) === accountId && previous.is_verified === false ? 'verified' : 'already_verified';
        }

        if (outcome === 'verified' || outcome === 'already_verified') {
            notify(pinia, i18n, outcome === 'verified'
                ? 'components.nav-auth.notifications.email-verified'
                : 'components.nav-auth.notifications.already-verified');
        } else {
            notify(pinia, i18n, rejected
                ? 'components.nav-auth.notifications.email-verification-failed'
                : 'components.nav-auth.notifications.email-verification-unconfirmed', 'error');
        }
        return rejected || outcome === 'verified' || outcome === 'already_verified' || status === 422;
    };

    const handleNativeUrl = async (rawUrl) => {
        const url = parseTrustedHttpsUrl(rawUrl);

        if (!url) {
            return true;
        }

        if (!navigator.onLine) {
            retainNativeAction(url);
            return false;
        }

        try {
            if (isDiscordCompletionUrl(url)) {
                // Capacitor can deliver the same launch through both URL APIs.
                const params = new URLSearchParams(url.hash.slice(1));
                const handoff = params.get('handoff');
                const state = params.get('state');
                if (handoff && (handledDiscordHandoffs.has(handoff) || processingDiscordHandoffs.has(handoff))) return true;
                if (handoff) processingDiscordHandoffs.add(handoff);
                const context = getNativeDiscordContext(state);
                const completed = await handleNativeDiscordCompletion(params, handoff, context);
                if (handoff) {
                    processingDiscordHandoffs.delete(handoff);
                    if (completed) handledDiscordHandoffs.add(handoff);
                }
                if (completed && state) clearNativeDiscordContext(state);
                return completed;
            }

            if (isPasswordResetUrl(url)) {
                await handlePasswordResetUrl(url);
                return true;
            }
            return await handleEmailVerificationUrl(url);
        } catch (error) {
            if (isTemporaryConnectivityFailure(error)) {
                retainNativeAction(url);
                console.warn('Authentication link is pending connectivity recovery:', error?.code ?? error?.message);
                return false;
            }
            if (isEmailVerificationUrl(url)) {
                notify(pinia, i18n, 'components.nav-auth.notifications.email-verification-unconfirmed', 'error');
                console.error('Failed to process native email verification link:', error?.response?.status ?? error?.message);
            } else {
                console.error('Failed to process native password reset link:', error?.name ?? 'Unknown error');
            }
            return true;
        }
    };

    let flushingNativeActions = false;
    const retryPendingNativeActions = async () => {
        if (flushingNativeActions || !navigator.onLine) return;
        flushingNativeActions = true;
        try {
            for (const [key, pending] of [...pendingNativeActions]) {
                if (pending.expiresAt <= Date.now()) {
                    pendingNativeActions.delete(key);
                    continue;
                }
                const completed = await handleNativeUrl(pending.url);
                if (completed) pendingNativeActions.delete(key);
            }
        } finally {
            flushingNativeActions = false;
        }
    };

    const handleBrowserVerificationResult = (to, from, failure) => {
        if (failure) return;
        const discordOutcome = to.query.discord_oauth;
        const discordOutcomeMessages = {
            linked: ['oauth.discord.link-success', 'success'],
            'signed-in': ['oauth.discord.signed-in', 'success'],
            cancelled: ['oauth.discord.link-canceled', 'warning'],
            'no-account': ['oauth.discord.no-linked-account', 'warning'],
            'email-unverified': ['oauth.discord.email-unverified', 'warning'],
            'account-conflict': ['oauth.discord.email-conflict', 'warning'],
            'already-linked': ['oauth.discord.already-linked', 'info'],
            'invalid-state': ['oauth.discord.invalid-state', 'error'],
            failed: ['oauth.discord.auth-failed', 'error'],
        };
        const discordNotification = discordOutcomeMessages[discordOutcome];

        if (discordNotification) {
            notify(pinia, i18n, discordNotification[0], discordNotification[1]);
            const destination = discordOutcome === 'signed-in'
                ? useNavigationStore(pinia).takeDestination({discord: true})
                : null;
            router.replace(destination ?? {
                path: to.path,
                query: {...to.query, discord_oauth: undefined},
                hash: to.hash,
            });
            return;
        }

        const succeeded = to.query.verified === '1';
        const failed = to.query.verification_failed === '1';

        if (!succeeded && !failed) {
            return;
        }

        notify(
            pinia,
            i18n,
            succeeded
                ? 'components.nav-auth.notifications.email-verified'
                : 'components.nav-auth.notifications.email-verification-failed',
            failed ? 'error' : 'success',
        );

        router.replace({
            path: to.path,
            query: {...to.query, verified: undefined, verification_failed: undefined},
            hash: to.hash,
        });
    };

    const removeAfterEach = router.afterEach(handleBrowserVerificationResult);

    if (!isNativeApp()) {
        return {launchReady: Promise.resolve(), dispose: removeAfterEach};
    }

    const activeHandoffs = new Set();
    let recovery = new AbortController();
    const handleAppUrlOpen = ({url}) => {
        // Do not let an earlier resume snapshot overwrite a new URL handoff.
        recovery.abort();
        recovery = new AbortController();
        const pending = handleNativeUrl(url);
        activeHandoffs.add(pending);
        return pending.finally(() => activeHandoffs.delete(pending));
    };
    const waitForHandoffs = async () => {
        while (activeHandoffs.size) await Promise.allSettled([...activeHandoffs]);
        return recovery.signal;
    };
    const appUrlListener = CapacitorApp.addListener('appUrlOpen', handleAppUrlOpen).catch((error) => {
        console.error('Failed to register the native URL listener:', error?.message);
        return null;
    });
    const launchUrl = CapacitorApp.getLaunchUrl()
        .then((launch) => handleNativeUrl(launch?.url))
        .catch((error) => {
            console.error('Failed to read the native launch URL:', error?.message);
        });
    const onConnectivityRestored = () => { retryPendingNativeActions(); };
    window.addEventListener('online', onConnectivityRestored);
    CapacitorApp.addListener('appStateChange', ({isActive}) => {
        if (isActive) retryPendingNativeActions();
    }).catch(error => console.warn('Unable to register auth handoff resume listener:', error.message));

    const handleNativeAuthExpired = () => {
        const store = useUserStore(pinia);
        // Startup may already be opening a public password-reset link.
        if (!store.user) return;

        store.clearUser();
        const destination = {name: 'homepage'};
        useNavigationStore(pinia).markMandatoryDestination(router.resolve(destination).fullPath);
        router.replace(destination);
    };
    window.addEventListener(nativeAuthExpiredEvent, handleNativeAuthExpired);

    const dispose = async () => {
        removeAfterEach();
        window.removeEventListener('online', onConnectivityRestored);
        window.removeEventListener(nativeAuthExpiredEvent, handleNativeAuthExpired);
        await launchUrl;
        const listener = await appUrlListener;
        await listener?.remove();
    };

    return {launchReady: launchUrl.then(waitForHandoffs), waitForHandoffs, dispose};
}
