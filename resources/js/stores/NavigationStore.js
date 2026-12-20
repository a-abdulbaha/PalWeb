import {isNativeApp} from '../utils/nativeAuthToken.js';
import {defineStore} from 'pinia';
import {reactive, ref, watch} from "vue";
import {useUserStore} from "./UserStore.js";
import {
    changeApplicationTheme,
    initializeClientTheme,
    reconcileThemeWithUser,
    themes as availableThemes,
} from '../runtime/preferences.js';

export const useNavigationStore = defineStore('NavigationStore', () => {
    const UserStore = useUserStore();

    const data = reactive({
        section: 'home',
        isOpen: false,
    });

    const showSignIn = ref(false);
    const showSignUp = ref(false);
    const showSendFeedback = ref(false);
    let mandatoryDestination = null;

    const markMandatoryDestination = path => { mandatoryDestination = path; };
    const isMandatoryDestination = route => mandatoryDestination === route.fullPath;
    const clearMandatoryDestination = route => {
        if (isMandatoryDestination(route)) mandatoryDestination = null;
    };

    let destination = null;
    const rememberDestination = path => { destination = path; };
    const hasDestination = () => Boolean(destination);

    // Browser OAuth reloads the SPA. Native OAuth may restart the entire WebView.
    const discordKey = 'palweb.discord.destination';
    const discordStorage = () => isNativeApp() ? localStorage : sessionStorage;
    const saveDiscordDestination = () => {
        try {
            const storage = discordStorage();
            storage.removeItem(discordKey);
            if (destination) {
                storage.setItem(discordKey, JSON.stringify({path: destination, expires: Date.now() + 10 * 60_000}));
            }
        } catch {
            // In-memory navigation still works when storage is unavailable.
        }
    };

    const takeDestination = ({discord = false} = {}) => {
        let path = destination;
        destination = null;
        try {
            const storage = discordStorage();
            const saved = storage.getItem(discordKey);
            storage.removeItem(discordKey);
            if (discord && saved) {
                const entry = JSON.parse(saved);
                if (entry.expires > Date.now()) path = entry.path;
            }
        } catch {
            // Ignore unavailable or invalid saved navigation.
        }
        return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') ? path : null;
    };

    watch([showSignIn, showSignUp], ([signIn, signUp]) => {
        if (!signIn && !signUp) takeDestination();
    });

    const toggleSidebar = () => {
        data.isOpen = !data.isOpen;
        document.body.style.overflow = data.isOpen ? 'hidden' : ''
    }

    const closeSidebar = () => {
        data.isOpen = false;
        document.body.style.overflow = ''
    }

    const themes = availableThemes;
    const activeTheme = ref(initializeClientTheme());

    const updateTheme = async (theme) => {
        const currentUser = UserStore.user;
        const result = await changeApplicationTheme(theme, currentUser);
        if (UserStore.user !== currentUser) return;

        activeTheme.value = result.theme;

        if (result.preferences && currentUser) {
            UserStore.setUser({
                ...currentUser,
                preferences: result.preferences,
            });
        }
    };

    watch(
        [() => UserStore.user?.id, () => UserStore.user?.preferences?.theme],
        () => {
            activeTheme.value = reconcileThemeWithUser(UserStore.user);
        },
    );

    return {
        data,
        themes,
        activeTheme,
        updateTheme,
        rememberDestination,
        hasDestination,
        saveDiscordDestination,
        takeDestination,
        markMandatoryDestination,
        isMandatoryDestination,
        clearMandatoryDestination,
        showSignIn,
        showSignUp,
        showSendFeedback,
        toggleSidebar,
        closeSidebar,
    };
});
