import {createApp} from 'vue';
import {createPinia} from 'pinia';
import App from './App.vue';
import i18n from './i18n';
import router from './router.js';
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import {registerSW} from 'virtual:pwa-register';
import 'vue3-carousel/dist/carousel.css';
import {useUserStore} from './stores/UserStore.js';
import {bootstrapHttp} from './http.js';
import {isNativeApp} from './utils/nativeAuthToken.js';
import {initializeNativeRecovery} from './runtime/nativeRecovery.js';
import {initializeAuthHandoffs} from './runtime/authHandoffs.js';
import {initializeNativePush} from './runtime/nativePush.js';
import {
    flushUserInterfacePreferenceSync,
    initializeUserInterfacePreferences,
    reconcileUserInterfacePreferencesWithUser,
} from './runtime/preferences.js';

registerSW({
    immediate: true,
    onNeedRefresh() {
        window.location.reload();
    },
    onRegisteredSW(_swUrl, registration) {
        if (!registration) {
            return;
        }

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                registration.update();
            }
        });

        setInterval(() => {
            registration.update();
        }, 60 * 60 * 1000);
    },
});

const pinia = createPinia();

const httpReady = bootstrapHttp().catch((error) => {
    console.error('Failed to bootstrap HTTP:', error);
});

initializeUserInterfacePreferences(i18n);

const syncUserInterfacePreferences = async (user = null) => {
    const result = await flushUserInterfacePreferenceSync(user);

    if (result.theme?.preferences && user && useUserStore(pinia).user === user) {
        useUserStore(pinia).setUser({
            ...user,
            preferences: result.theme.preferences,
        });
    }

    return result;
};

const applyUserPreferences = (user) => {
    reconcileUserInterfacePreferencesWithUser(i18n, user);
    syncUserInterfacePreferences(user).catch((error) => {
        console.error('Failed to sync interface preferences:', error);
    });
};

let discordAuthenticated = false;
const {launchReady, waitForHandoffs} = initializeAuthHandoffs({
    pinia, router, httpReady, i18n,
    onDiscordAuthenticated(user) {
        discordAuthenticated = true;
        applyUserPreferences(user);
    },
});

const bootstrapCurrentUser = async () => {
    try {
        // Give a cold-start handoff first chance to establish the session.
        await Promise.all([httpReady, launchReady]);
        if (discordAuthenticated) return;

        const store = useUserStore(pinia);
        const user = await store.fetchCurrentUser();
        if (!discordAuthenticated && store.user === user) {
            applyUserPreferences(user);
        }
    } catch (error) {
        console.error('Failed to bootstrap the current user:', error);
    }
};

const native = isNativeApp();
window.Pusher = Pusher;
window.Echo = new Echo({
    broadcaster: 'reverb',
    ...(native && {
        channelAuthorization: {
            customHandler({socketId, channelName}, callback) {
                window.axios.post('/api/broadcasting/auth', {
                    socket_id: socketId,
                    channel_name: channelName,
                }, {timeout: 15000}).then(
                    ({data}) => callback(null, data),
                    (error) => callback(error, null),
                );
            },
        },
    }),
    key: (native && import.meta.env.VITE_NATIVE_REVERB_APP_KEY) || import.meta.env.VITE_REVERB_APP_KEY,
    wsHost: (native && import.meta.env.VITE_NATIVE_REVERB_HOST) || import.meta.env.VITE_REVERB_HOST,
    wsPort: import.meta.env.VITE_REVERB_PORT ?? 80,
    wssPort: import.meta.env.VITE_REVERB_PORT ?? 443,
    forceTLS: ['https', 'wss'].includes(import.meta.env.VITE_REVERB_SCHEME ?? 'https'),
    enabledTransports: ['ws', 'wss'],
});

router.beforeEach((to) => {
    if (navigator.onLine) {
        return;
    }

    if (to.name === 'offline') {
        return;
    }

    return {
        name: 'offline',
        replace: true,
    };
});

createApp(App)
    .use(i18n)
    .use(pinia)
    .use(router)
    .mount('#app');

const startup = bootstrapCurrentUser();
if (native) {
    initializeNativeRecovery({pinia, router, startup, waitForHandoffs, applyUserPreferences});
    initializeNativePush({store: useUserStore(pinia), router, startup});
} else {
    window.addEventListener('online', () => {
        syncUserInterfacePreferences(useUserStore(pinia).user).catch((error) => {
            console.error('Failed to sync interface preferences:', error);
        });
    });
}
