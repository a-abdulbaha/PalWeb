import {ref} from 'vue';
import {useRouter} from 'vue-router';
import {Browser} from '@capacitor/browser';
import {useNavigationStore} from '../stores/NavigationStore.js';
import {useUserStore} from '../stores/UserStore.js';
import {useNotifier} from './useNotifier.js';
import {syncCsrfToken} from '../utils/csrfToken.js';
import {clearNativeAuthToken} from '../http.js';
import {isNativeApp} from '../utils/nativeAuthToken.js';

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
            const { data } = await axios.get(native ? '/api/auth/discord/native' : '/api/auth/discord', {
                params: {intent},
            });

            if (data.redirect_url) {
                if (intent === 'sign-in') NavigationStore.saveDiscordDestination();
                if (native) {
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
            const { data } = await axios.post('/api/auth/signout');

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

            router.push({ name: 'homepage' });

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
