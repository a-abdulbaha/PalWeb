import {App as CapacitorApp} from '@capacitor/app';
import {useUserStore} from '../stores/UserStore.js';
import {useAcademyStateStore} from '../stores/AcademyStateStore.js';
import {useNavigationStore} from '../stores/NavigationStore.js';
import {accessRedirect} from '../router.js';
import {retryNativeAuthStorage} from '../http.js';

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
    let subscriptionRetries = 0;

    const recover = async () => {
        await startup;
        const signal = await waitForHandoffs();
        if (!active || !navigator.onLine) return;

        await retryNativeAuthStorage();

        if (pusher.connection.state !== 'connected') pusher.connect();

        const user = await store.fetchCurrentUser({force: true, signal});
        if (signal.aborted || !user || store.user !== user) return;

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
        if (channel && !channel.subscribed && pusher.connection.state === 'connected') {
            // Close the gap between the REST snapshot and a slow resubscription.
            channel.unbind('pusher:subscription_succeeded', onRejoined);
            channel.bind('pusher:subscription_succeeded', onRejoined, channel);
            channel.unbind('pusher:subscription_error', onSubscriptionError);
            channel.bind('pusher:subscription_error', onSubscriptionError, channel);
            if (!channel.subscriptionPending) pusher.subscribe(channel.name);
        }

        if (store.user?.id === user.id && user.is_verified && (store.isStudent || store.isAdmin)) {
            await academy.refreshState();
        }
    };

    function onSubscriptionError() {
        this.unbind('pusher:subscription_error', onSubscriptionError);
        if (subscriptionRetries < 3) schedule(1000 * 2 ** subscriptionRetries++);
    }

    function onRejoined() {
        this.unbind('pusher:subscription_succeeded', onRejoined);
        this.unbind('pusher:subscription_error', onSubscriptionError);
        subscriptionRetries = 0;
        schedule();
    }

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
