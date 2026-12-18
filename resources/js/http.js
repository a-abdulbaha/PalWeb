import axios from 'axios';
import {syncCsrfToken} from './utils/csrfToken.js';
import {
    isNativeApp,
    readNativeAuthToken,
    removeNativeAuthToken,
    saveNativeAuthToken,
} from './utils/nativeAuthToken.js';

const csrfTokenEndpoint = '/api/csrf-token';
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? import.meta.env.VITE_WEB_APP_URL ?? null;
const nativeAuthExpiredEvent = 'palweb:native-auth-expired';

let nativeAuthToken = null;
let nativeTokenReady = Promise.resolve();
let handlingNativeAuthExpiry = null;

function isNativeWebViewOrigin() {
    return isNativeApp();
}

async function fetchCsrfToken() {
    const response = await fetch(csrfTokenEndpoint, {
        headers: {
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'same-origin',
    });

    if (!response.ok) {
        throw new Error(`CSRF token bootstrap failed with status ${response.status}.`);
    }

    const data = await response.json();

    return data.csrfToken || null;
}

async function resolveCsrfToken() {
    if (isNativeWebViewOrigin()) {
        return null;
    }

    const bladeToken = document.querySelector('meta[name="csrf-token"]')?.content || null;

    if (bladeToken) {
        return bladeToken;
    }

    try {
        return await fetchCsrfToken();

    } catch (error) {
        console.error('Failed to fetch CSRF token:', error);

        return null;
    }
}

function bootstrapAxios() {
    window.axios = axios;

    if (isNativeWebViewOrigin() && apiBaseUrl) {
        axios.defaults.baseURL = apiBaseUrl;
    }

    axios.defaults.headers.common['Accept'] = 'application/json';
    axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';
    axios.defaults.withCredentials = !isNativeWebViewOrigin();

    axios.interceptors.request.use(async (config) => {
        if (!isNativeWebViewOrigin()) {
            return config;
        }

        await nativeTokenReady;

        config.withCredentials = false;
        config.withXSRFToken = false;
        config.headers.delete('X-CSRF-TOKEN');
        config.headers.delete('X-XSRF-TOKEN');
        config.headers.set('X-Native-App', '1');

        if (config.url !== '/api/auth/native/signin' && nativeAuthToken) {
            config.headers.set('Authorization', `Bearer ${nativeAuthToken}`);
        } else {
            config.headers.delete('Authorization');
        }

        return config;
    });

    axios.interceptors.response.use((response) => {
        const csrfToken = response?.data?.csrf_token;

        if (csrfToken) {
            syncCsrfToken(csrfToken);
        }

        return response;
    }, async (error) => {
        if (isNativeWebViewOrigin() && error?.response?.status === 401 && nativeAuthToken) {
            if (!handlingNativeAuthExpiry) {
                nativeAuthToken = null;
                handlingNativeAuthExpiry = (async () => {
                    try {
                        await removeNativeAuthToken();
                    } catch (storageError) {
                        console.error('Failed to remove expired native auth token:', storageError);
                    }

                    window.dispatchEvent(new Event(nativeAuthExpiredEvent));
                })().finally(() => {
                    handlingNativeAuthExpiry = null;
                });
            }

            await handlingNativeAuthExpiry;
        }

        return Promise.reject(error);
    });
}

export async function bootstrapHttp() {
    bootstrapAxios();

    if (isNativeWebViewOrigin()) {
        nativeTokenReady = readNativeAuthToken().then((token) => {
            nativeAuthToken = token;
        });
        await nativeTokenReady;

        return null;
    }

    const csrfToken = await resolveCsrfToken();

    syncCsrfToken(csrfToken);

    return csrfToken;
}

export async function storeNativeAuthToken(token) {
    await saveNativeAuthToken(token);
    nativeAuthToken = token;
    handlingNativeAuthExpiry = null;
}

export async function clearNativeAuthToken() {
    nativeAuthToken = null;
    await removeNativeAuthToken();
}

export {nativeAuthExpiredEvent};
