import {App as CapacitorApp} from '@capacitor/app';
import {Browser} from '@capacitor/browser';
import {isNativeApp} from '../utils/nativeAuthToken.js';
import {nativeAuthExpiredEvent, storeNativeAuthToken} from '../http.js';
import {useNotificationStore} from '../stores/NotificationStore.js';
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

export function initializeAuthHandoffs({pinia, router, httpReady, i18n}) {
    const handledDiscordHandoffs = new Set();

    const handleNativeDiscordCompletion = async (url) => {
        if (!isDiscordCompletionUrl(url)) {
            return false;
        }

        await Browser.close().catch(() => {});

        const completionParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        const handoff = completionParams.get('handoff');
        let outcome = completionParams.get('outcome');

        if (handoff) {
            if (handledDiscordHandoffs.has(handoff)) {
                return true;
            }
            handledDiscordHandoffs.add(handoff);

            try {
                await httpReady;
                const {data} = await axios.post('/api/auth/discord/native/complete', {handoff});
                await storeNativeAuthToken(data.token);
                useUserStore(pinia).setUser(data.user || null);
                outcome = data.outcome;
            } catch (error) {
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

        await router.replace({name: 'homepage'});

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
            return;
        }

        await httpReady;
        const {data} = await axios.get(url.href);

        try {
            const currentUser = await axios.get('/api/auth/user');
            useUserStore(pinia).setUser(currentUser.data.user || null);
        } catch (error) {
            // A signed email link can verify an address after the native token expires.
            console.error('Unable to refresh the user after email verification:', error?.response?.status ?? error?.message);
        }

        notify(
            pinia,
            i18n,
            data.outcome === 'already_verified'
                ? 'components.nav-auth.notifications.already-verified'
                : 'components.nav-auth.notifications.email-verified',
        );
    };

    const handleNativeUrl = async (rawUrl) => {
        const url = parseTrustedHttpsUrl(rawUrl);

        if (!url) {
            return;
        }

        try {
            if (await handleNativeDiscordCompletion(url)) {
                return;
            }

            await handlePasswordResetUrl(url);
            await handleEmailVerificationUrl(url);
        } catch (error) {
            if (isEmailVerificationUrl(url)) {
                notify(pinia, i18n, 'components.nav-auth.notifications.email-verification-failed', 'error');
                console.error('Failed to process native email verification link:', error?.response?.status ?? error?.message);
            } else {
                console.error('Failed to process native password reset link:', error?.name ?? 'Unknown error');
            }
        }
    };

    const handleBrowserVerificationResult = (to) => {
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
            router.replace({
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
        return removeAfterEach;
    }

    const handleAppUrlOpen = ({url}) => handleNativeUrl(url);
    const appUrlListener = CapacitorApp.addListener('appUrlOpen', handleAppUrlOpen).catch((error) => {
        console.error('Failed to register the native URL listener:', error?.message);
        return null;
    });
    const launchUrl = CapacitorApp.getLaunchUrl()
        .then((launch) => handleNativeUrl(launch?.url))
        .catch((error) => {
            console.error('Failed to read the native launch URL:', error?.message);
        });

    const handleNativeAuthExpired = () => {
        useUserStore(pinia).clearUser();
        router.replace({name: 'homepage'});
    };
    window.addEventListener(nativeAuthExpiredEvent, handleNativeAuthExpired);

    return async () => {
        removeAfterEach();
        window.removeEventListener(nativeAuthExpiredEvent, handleNativeAuthExpired);
        await launchUrl;
        const listener = await appUrlListener;
        await listener?.remove();
    };
}
