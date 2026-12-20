import {App as CapacitorApp} from '@capacitor/app';
import {watch} from 'vue';
import {useUserStore} from '../stores/UserStore.js';
import {useAcademyStateStore} from '../stores/AcademyStateStore.js';
import {useNavigationStore} from '../stores/NavigationStore.js';
import {accessRedirect} from '../router.js';
import {retryNativeAuthStorage} from '../http.js';
import {monitorPrivateChannelSubscription} from './privateChannelSubscription.js';

export function initializeNativeRecovery({pinia, router, startup, waitForHandoffs, applyUserPreferences}) {
    const store = useUserStore(pinia);
    const academy = useAcademyStateStore(pinia);
    const {pusher} = window.Echo.connector;
    let active = true;
    let connectedBefore = pusher.connection.state === 'connected';
    let timer;
    let running = false;
    let pending = false;
    let retries = 0;
    let monitoredChannelName = null;
    let channelMonitor = null;

    watch(() => store.user?.id ?? null, userId => {
        const nextChannelName = userId ? `private-users.${userId}` : null;
        if (monitoredChannelName && monitoredChannelName !== nextChannelName) {
            channelMonitor?.release();
            channelMonitor = null;
            monitoredChannelName = null;
        }
    });

    const recover = async () => {
        await startup;
        const signal = await waitForHandoffs();
        if (!active || !navigator.onLine) return;

        await retryNativeAuthStorage();

        if (pusher.connection.state !== 'connected') pusher.connect();

        const user = await store.fetchCurrentUser({force: true, signal});
        if (signal.aborted || store.user !== user) return;
        if (!user) {
            channelMonitor?.release();
            channelMonitor = null;
            monitoredChannelName = null;
            return;
        }

        // Deck membership can change on another device while this app sleeps.
        store.invalidateDecks();

        applyUserPreferences(user);
        const redirect = accessRedirect(router.currentRoute.value, store);
        if (redirect) {
            const navigation = useNavigationStore(pinia);
            navigation.markMandatoryDestination(router.resolve(redirect).fullPath);
            await router.replace(redirect);
        }

        // Pusher normally resubscribes on reconnect. Retry failed authorization
        // on the existing channel without adding another set of Echo listeners.
        const channel = pusher.channel(`private-users.${user.id}`);
        if (monitoredChannelName !== channel?.name) {
            channelMonitor?.release();
            channelMonitor = channel ? monitorPrivateChannelSubscription(channel, pusher) : null;
            monitoredChannelName = channel?.name ?? null;
        }
        if (channel && !channel.subscribed && !channel.subscriptionPending
            && pusher.connection.state === 'connected') {
            channelMonitor?.retryNow();
        }

        if (store.user?.id === user.id && user.is_verified && (store.isStudent || store.isAdmin)) {
            await academy.refreshState();
        }
    };

    const schedule = (delay = 250) => {
        clearTimeout(timer);
        if (!active || !navigator.onLine) return;
        timer = setTimeout(async () => {
            if (running) {
                pending = true;
                return;
            }
            running = true;
            try {
                await recover();
                retries = 0;
            } catch (error) {
                if (error.code === 'ERR_CANCELED') {
                    pending = true;
                    return;
                }
                console.warn('Native recovery failed:', error.response?.status ?? error.code);
                if (!error.response || error.response.status >= 500) {
                    if (retries < 3) schedule(1000 * 2 ** retries++);
                }
            } finally {
                running = false;
                if (pending) {
                    pending = false;
                    schedule();
                }
            }
        }, delay);
    };

    startup.then(() => schedule());
    window.addEventListener('online', () => schedule());
    CapacitorApp.addListener('appStateChange', ({isActive}) => {
        active = isActive;
        if (active) schedule();
        else clearTimeout(timer);
    }).catch(error => console.warn('Unable to register native resume listener:', error.message));

    pusher.connection.bind('connected', () => {
        if (connectedBefore) schedule();
        connectedBefore = true;
    });
}
