import {ref} from 'vue';
import {useRouter} from 'vue-router';
import {Browser} from '@capacitor/browser';
import {useNavigationStore} from '../stores/NavigationStore.js';
import {useUserStore} from '../stores/UserStore.js';
import {useNotifier} from './useNotifier.js';
import {syncCsrfToken} from '../utils/csrfToken.js';
import {clearNativeAuthToken, getNativeSessionVersion, saveNativeDiscordContext} from '../http.js';
import {isNativeApp} from '../utils/nativeAuthToken.js';
import {getNativePushController} from '../runtime/nativePush.js';
import {getWebPushSubscription} from '../push.js';

export function useAuth() {
    const router = useRouter();

    const UserStore = useUserStore();
    const NavigationStore = useNavigationStore();
    const Notifier = useNotifier();

    const signingOut = ref(false);
    const startingDiscordAuth = ref(false);
    const revokingDiscord = ref(false);

    const startDiscordAuth = async (intent = 'sign-in') => {
        if (startingDiscordAuth.value) return;

        startingDiscordAuth.value = true;

        try {
            const native = isNativeApp();
            const initiatingSessionVersion = native ? getNativeSessionVersion() : null;
            const { data } = await axios.get(native ? '/api/auth/discord/native' : '/api/auth/discord', {
                params: {intent},
            });

            if (data.redirect_url) {
                if (intent === 'sign-in') NavigationStore.saveDiscordDestination();
                if (native) {
                    if (initiatingSessionVersion !== getNativeSessionVersion()) {
                        if (intent === 'sign-in') NavigationStore.takeDestination({discord: true});
                        Notifier.notify({key: 'oauth.discord.auth-failed', type: 'warning'});
                        return;
                    }
                    const state = data.state || new URL(data.redirect_url).searchParams.get('state');
                    if (!saveNativeDiscordContext(state, intent, initiatingSessionVersion)) {
                        if (intent === 'sign-in') NavigationStore.takeDestination({discord: true});
                        Notifier.notify({key: 'oauth.discord.auth-failed', type: 'error'});
                        return;
                    }
                    await Browser.open({url: data.redirect_url});
                } else {
                    window.location.href = data.redirect_url;
                }
                return;
            }

            Notifier.notify({
                message: data.message,
                type: data.success === true ? 'success' : 'error',
            });

        } catch (error) {
            const status = error?.response?.status;

            Notifier.notify({
                message: error?.response?.data?.message ?? 'Failed to start Discord authentication.',
                type: status === 409 ? 'info' : 'error',
            });

        } finally {
            startingDiscordAuth.value = false;
        }
    };

    const revokeDiscord = async () => {
        if (revokingDiscord.value) return;

        revokingDiscord.value = true;

        try {
            const { data } = await axios.post('/api/auth/discord/revoke');

            if (data.user) {
                UserStore.setUser(data.user);
            }

            Notifier.notify({
                message: data.message,
                type: data.success ? 'success' : 'error',
            });

        } catch (error) {
            Notifier.notify({
                message: error?.response?.data?.message ?? 'Failed to disconnect Discord account.',
                type: 'error',
            });

        } finally {
            revokingDiscord.value = false;
        }
    };

    const signOut = async ({ afterSignOut = null } = {}) => {
        if (signingOut.value) return;

        signingOut.value = true;

        try {
            let nativePushToken = null;
            let browserPushEndpoint = null;
            if (isNativeApp()) {
                try {
                    nativePushToken = await getNativePushController()?.unregisterForSignOut() ?? null;
                } catch (error) {
                    console.warn('Unable to detach native push token during sign-out:', error.response?.status ?? error.message);
                }
            } else {
                try {
                    browserPushEndpoint = (await getWebPushSubscription())?.endpoint ?? null;
                } catch (error) {
                    console.warn('Unable to read browser push subscription during sign-out:', error.message);
                }
            }

            const { data } = await axios.post('/api/auth/signout', {
                native_push_token: nativePushToken,
                browser_push_endpoint: browserPushEndpoint,
            });

            if (isNativeApp()) {
                try {
                    await clearNativeAuthToken();
                } catch (error) {
                    console.error('Failed to remove signed-out native auth token:', error);
                }
            }

            syncCsrfToken(data.csrf_token);

            UserStore.clearUser();

            await afterSignOut?.(data);

            Notifier.notify({
                key: 'user.notifications.signed-out',
                params: {
                    user: data.user,
                },
            });

            const destination = {name: 'homepage'};
            NavigationStore.markMandatoryDestination(router.resolve(destination).fullPath);
            router.push(destination);

        } finally {
            signingOut.value = false;
        }
    };

    return {
        signingOut,
        startingDiscordAuth,
        revokingDiscord,
        startDiscordAuth,
        revokeDiscord,
        signOut,
    };
}
