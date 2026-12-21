import {getNativeSessionVersion} from '../http.js';

const localeStorageKey = 'palweb.locale';
const pendingLocaleSyncStorageKey = user => `palweb.locale.pendingSync.${user.id}`;
export const supportedLocales = ['en', 'es', 'ar'];
export const defaultLocale = 'en';

const themeStorageKey = 'palweb.theme';
const pendingThemeSyncStorageKey = user => `palweb.theme.pendingSync.${user.id}`;
export const themes = ['PalWebOS', 'Watermelon', 'Nabatean', 'Jerusalem', 'Falastin', 'Msaxxan'];
export const defaultTheme = 'Msaxxan';

function storage() {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

function getStoredValue(key) {
    return storage()?.getItem(key) ?? null;
}

function setStoredValue(key, value) {
    storage()?.setItem(key, value);
}

function removeStoredValue(key) {
    storage()?.removeItem(key);
}

export function normalizeLocale(value) {
    if (!value || typeof value !== 'string') {
        return null;
    }

    const locale = value.toLowerCase().replace('_', '-').split('-')[0];

    return supportedLocales.includes(locale) ? locale : null;
}

export function normalizeTheme(value) {
    return themes.includes(value) ? value : null;
}

function storedLocale() {
    return normalizeLocale(getStoredValue(localeStorageKey));
}

function storedTheme() {
    return normalizeTheme(getStoredValue(themeStorageKey));
}

function browserLocale() {
    const languages = [
        ...(navigator.languages ?? []),
        navigator.language,
    ];

    return languages.map(normalizeLocale).find(Boolean) ?? null;
}

export function applyLocale(i18n, locale, {persist = true} = {}) {
    const nextLocale = normalizeLocale(locale) ?? defaultLocale;

    i18n.global.locale.value = nextLocale;
    document.documentElement.lang = nextLocale;

    if (persist) {
        setStoredValue(localeStorageKey, nextLocale);
    }

    return nextLocale;
}

export function applyTheme(theme, {persist = true} = {}) {
    const nextTheme = normalizeTheme(theme) ?? defaultTheme;

    document.documentElement.classList.remove(...themes.map((value) => `theme-${value}`));
    document.documentElement.classList.add(`theme-${nextTheme}`);

    if (persist) {
        setStoredValue(themeStorageKey, nextTheme);
    }

    return nextTheme;
}

export function initializeClientLocale(i18n) {
    return applyLocale(
        i18n,
        storedLocale()
            ?? browserLocale()
            ?? defaultLocale,
    );
}

export function initializeClientTheme() {
    return applyTheme(
        storedTheme()
            ?? defaultTheme,
    );
}

export function initializeUserInterfacePreferences(i18n) {
    return {
        locale: initializeClientLocale(i18n),
        theme: initializeClientTheme(),
    };
}

function pendingLocaleFor(user) {
    return user ? normalizeLocale(getStoredValue(pendingLocaleSyncStorageKey(user))) : null;
}

function pendingThemeFor(user) {
    return user ? normalizeTheme(getStoredValue(pendingThemeSyncStorageKey(user))) : null;
}

export function reconcileLocaleWithUser(i18n, user) {
    if (!user) {
        return applyLocale(i18n, storedLocale() ?? browserLocale() ?? defaultLocale);
    }

    const pending = pendingLocaleFor(user);
    if (pending) {
        return applyLocale(i18n, pending, {persist: false});
    }

    const userLocale = normalizeLocale(user?.language);

    return applyLocale(i18n, userLocale ?? storedLocale() ?? browserLocale() ?? defaultLocale, {persist: false});
}

export function reconcileThemeWithUser(user) {
    if (!user) {
        return initializeClientTheme();
    }

    const userTheme = pendingThemeFor(user) ?? normalizeTheme(user?.preferences?.theme);

    if (!userTheme) {
        return applyTheme(storedTheme() ?? defaultTheme, {persist: false});
    }

    return applyTheme(userTheme, {persist: false});
}

export function reconcileUserInterfacePreferencesWithUser(i18n, user) {
    return {
        locale: reconcileLocaleWithUser(i18n, user),
        theme: reconcileThemeWithUser(user),
    };
}

export async function flushLocalePreferenceSync(user) {
    const pendingLocale = pendingLocaleFor(user);

    if (!pendingLocale || !navigator.onLine) {
        return null;
    }

    const {data} = await axios.post(`/api/language/${pendingLocale}`, null, {
        nativeSessionVersion: getNativeSessionVersion(),
    });
    if (data.locale === pendingLocale && pendingLocaleFor(user) === pendingLocale) {
        removeStoredValue(pendingLocaleSyncStorageKey(user));
    }

    return data.locale;
}

export async function flushThemePreferenceSync(user = null) {
    const pendingTheme = pendingThemeFor(user);

    if (!pendingTheme || !navigator.onLine || !user?.is_verified) {
        return null;
    }

    const {data} = await axios.patch('/api/auth/preferences', {
        theme: pendingTheme,
    }, {nativeSessionVersion: getNativeSessionVersion()});

    const syncedTheme = normalizeTheme(data.preferences?.theme) ?? pendingTheme;

    if (syncedTheme === pendingTheme && pendingThemeFor(user) === pendingTheme) {
        removeStoredValue(pendingThemeSyncStorageKey(user));
    }

    return {
        preferences: data.preferences,
        theme: syncedTheme,
    };
}

export async function flushUserInterfacePreferenceSync(user = null) {
    const [locale, theme] = await Promise.all([
        flushLocalePreferenceSync(user),
        flushThemePreferenceSync(user),
    ]);

    return {
        locale,
        theme,
    };
}

export async function changeApplicationLocale(i18n, locale, user = null) {
    const nextLocale = applyLocale(i18n, locale, {persist: !user});

    if (!user) return nextLocale;

    setStoredValue(pendingLocaleSyncStorageKey(user), nextLocale);

    if (!navigator.onLine) {
        return nextLocale;
    }

    try {
        await flushLocalePreferenceSync(user);
    } catch (error) {
        console.error('Failed to sync locale preference:', error);
    }

    return nextLocale;
}

export async function changeApplicationTheme(theme, user = null) {
    const nextTheme = applyTheme(theme, {persist: !user});

    if (user) setStoredValue(pendingThemeSyncStorageKey(user), nextTheme);

    if (!navigator.onLine || !user?.is_verified) {
        return {
            preferences: null,
            theme: nextTheme,
        };
    }

    try {
        return await flushThemePreferenceSync(user);
    } catch (error) {
        console.error('Failed to sync theme preference:', error);

        return {
            preferences: null,
            theme: nextTheme,
        };
    }
}
