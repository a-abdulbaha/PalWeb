import axios from 'axios';
import {Capacitor} from '@capacitor/core';

export async function enableWebPush() {
    if (Capacitor.isNativePlatform()) {
        throw new Error('Browser push notifications are unavailable in the native app.');
    }

    if (!('serviceWorker' in navigator)) {
        throw new Error('Service workers are not supported in this browser.');
    }

    if (!('PushManager' in window)) {
        throw new Error('Push notifications are not supported in this browser. If you are using Safari, download the app via "Add to Home Screen" to enable push notifications.');
    }

    const permission = await Notification.requestPermission();

    if (permission !== 'granted') {
        throw new Error('Permission to send notifications was not granted. If you are using Safari & were never prompted, you may need to explicitly allow websites to ask for permission in the browser settings.');
    }

    const registration = await navigator.serviceWorker.ready;

    const vapidPublicKey = import.meta.env.VITE_WEB_PUSH_VAPID_PUBLIC_KEY;

    if (!vapidPublicKey) {
        throw new Error('Missing VITE_WEB_PUSH_VAPID_PUBLIC_KEY.');
    }

    const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });

    const {data} = await attachWebPushSubscription(subscription);

    return data;
}

export async function getWebPushSubscription() {
    if (Capacitor.isNativePlatform() || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        return null;
    }

    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.pushManager.getSubscription() ?? null;
}

export async function attachWebPushSubscription(subscription) {
    const payload = typeof subscription?.toJSON === 'function'
        ? subscription.toJSON()
        : subscription;
    const {data} = await axios.post('/api/push-subscriptions', {
        ...payload,
        locale: document.documentElement.lang,
    });
    return {data};
}

export async function disableWebPush() {
    if (Capacitor.isNativePlatform()) {
        throw new Error('Browser push notifications are unavailable in the native app.');
    }

    if (!('serviceWorker' in navigator)) {
        throw new Error('Service workers are not supported in this browser.');
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
        return {message: 'No active push subscription found.'};
    }

    const {data} = await axios.delete('/api/push-subscriptions', {
        data: {endpoint: subscription.endpoint},
    });

    await subscription.unsubscribe();

    return data;
}

function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding)
        .replace(/-/g, '+')
        .replace(/_/g, '/');

    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }

    return outputArray;
}
