import {Capacitor} from '@capacitor/core';
import {PushNotifications} from '@capacitor/push-notifications';
import {App as CapacitorApp} from '@capacitor/app';
import {watch} from 'vue';
import axios from 'axios';

let nativePushController = null;
export const getNativePushController = () => nativePushController;

export function initializeNativePush({store, router, startup}) {
    if (!Capacitor.isNativePlatform()) return null;

    let token = null;
    let active = true;
    let listeners = [];
    let syncPromise = Promise.resolve();
    const preferenceKey = 'palweb.native.push-enabled';
    let enabled = localStorage.getItem(preferenceKey) === 'true';
    const syncToken = async () => {
        if (!active || !enabled || !token) return;
        if (!store.user) return;
        syncPromise = syncPromise.then(() => axios.post('/api/push-subscriptions/native', {
            token,
            platform: Capacitor.getPlatform(),
            locale: document.documentElement.lang,
        })).catch(error => console.warn('Unable to register native push token:', error.response?.status ?? error.message));
        await syncPromise;
    };

    const enable = async () => {
        let permission = await PushNotifications.checkPermissions();
        if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
            permission = await PushNotifications.requestPermissions();
        }
        if (permission.receive !== 'granted') {
            enabled = false;
            localStorage.setItem(preferenceKey, 'false');
            return false;
        }

        active = true;
        enabled = true;
        localStorage.setItem(preferenceKey, 'true');
        await PushNotifications.register();
        await syncToken();
        return true;
    };

    const disable = async () => {
        active = false;
        await syncPromise;
        if (token) {
            try {
                await axios.delete('/api/push-subscriptions/native', {data: {token}});
            } catch (error) {
                active = true;
                throw error;
            }
        }
        enabled = false;
        localStorage.setItem(preferenceKey, 'false');
        await PushNotifications.unregister();
        return false;
    };

    const unregisterForSignOut = async () => {
        await syncPromise;
        if (token) {
            try {
                await axios.delete('/api/push-subscriptions/native', {data: {token}});
            } catch (error) {
                console.warn('Push token cleanup will be completed by sign-out:', error.response?.status ?? error.message);
            }
        }
        return token;
    };

    const setup = async () => {
        listeners.push(await PushNotifications.addListener('registration', result => {
            token = result.value;
            syncToken();
        }));
        listeners.push(await PushNotifications.addListener('registrationError', error => {
            console.warn('Native push registration failed:', error.error);
        }));
        listeners.push(await PushNotifications.addListener('pushNotificationReceived', notification => {
            // Foreground native push is shown in-app; the OS owns background display.
            window.dispatchEvent(new CustomEvent('palweb:native-push', {detail: notification}));
        }));
        listeners.push(await PushNotifications.addListener('pushNotificationActionPerformed', async event => {
            await startup;
            await router.isReady();
            const path = event.notification?.data?.url;
            if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) {
                await router.push(path);
            }
        }));

        if (Capacitor.getPlatform() === 'android') {
            await PushNotifications.createChannel({
                id: 'palweb_reminders',
                name: 'Card review reminders',
                description: 'Reminders to review due Cards',
                importance: 4,
                visibility: 1,
            });
        }

        const permission = await PushNotifications.checkPermissions();
        enabled = enabled && permission.receive === 'granted';
        if (enabled) await PushNotifications.register();
        watch(() => store.user?.id ?? null, () => syncToken(), {immediate: true});
        window.addEventListener('online', syncToken);
        CapacitorApp.addListener('appStateChange', ({isActive}) => {
            if (isActive) syncToken();
        }).catch(error => console.warn('Unable to register native push resume listener:', error.message));
    };

    nativePushController = {
        enable,
        disable,
        unregisterForSignOut,
        get enabled() { return enabled; },
        async refresh() {
            const permission = await PushNotifications.checkPermissions();
            enabled = enabled && permission.receive === 'granted';
            return enabled;
        },
    };
    setup().catch(error => console.warn('Unable to initialize native push:', error.message));
    return nativePushController;
}
