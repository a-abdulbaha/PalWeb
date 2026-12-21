import {defineStore} from 'pinia';
import {computed, ref, watch} from 'vue';
import {useNotificationStore} from "./NotificationStore.js";
import {useUser} from "../composables/users/useUser.js";
import i18n from '../i18n.js';
import {reconcileUserInterfacePreferencesWithUser} from '../runtime/preferences.js';

export const useUserStore = defineStore('UserStore', () => {
    const currentUser = ref(null);
    const hasFetchedCurrentUser = ref(false);
    let currentUserRequest = null;
    let userVersion = 0;

    const user = computed(() => currentUser.value);

    const {isAdmin, isStudent, isUser, highestRole} = useUser(user);
    const isSuperuser = computed(() => !!user.value?.is_superuser);

    const NotificationStore = useNotificationStore();

    const decks = ref([]);
    const hasFetchedDecks = ref(false);
    const deckFetchError = ref(false);
    let deckCacheVersion = 0;
    let decksRequest = null;

    const resetUserState = () => {
        deckCacheVersion++;
        decks.value = [];
        hasFetchedDecks.value = false;
        deckFetchError.value = false;
    };

    const invalidateDecks = () => resetUserState();

    const setUser = (newUser) => {
        if ((currentUser.value?.id ?? null) !== (newUser?.id ?? null)) {
            resetUserState();
        }
        userVersion++;
        hasFetchedCurrentUser.value = true;
        currentUser.value = newUser || null;
        if (!newUser) {
            reconcileUserInterfacePreferencesWithUser(i18n, null);
        }
    };

    const clearUser = () => {
        setUser(null);
    };

    const fetchCurrentUser = async ({force = false, signal} = {}) => {
        if (!force && hasFetchedCurrentUser.value) {
            return user.value;
        }

        if (currentUserRequest) {
            return currentUserRequest;
        }

        currentUserRequest = (async () => {
            try {
                const version = userVersion;
                const {data} = await axios.get('/api/auth/user', {
                    headers: {'Cache-Control': 'no-cache'},
                    timeout: 15000,
                    signal,
                });
                if (!signal?.aborted && version === userVersion) {
                    setUser(data.user || null);
                }
                return user.value;

            } finally {
                currentUserRequest = null;
            }
        })();

        return currentUserRequest;
    };

    watch(
        () => user.value?.id,
        async (newId, oldId) => {
            if (newId !== oldId) {
                await NotificationStore.refreshBrowserSubscriptionState({user: user.value});
            }
        }
    );

    const fetchDecks = async ({force = false} = {}) => {
        const accountId = user.value?.id;
        if (!accountId) return [];
        if (hasFetchedDecks.value && !force) return decks.value;

        const requestUserVersion = userVersion;
        const requestCacheVersion = deckCacheVersion;
        if (decksRequest?.accountId === accountId
            && decksRequest.userVersion === requestUserVersion
            && decksRequest.cacheVersion === requestCacheVersion) {
            return decksRequest.promise;
        }

        deckFetchError.value = false;
        let promise;
        promise = (async () => {
            try {
                const response = await axios.get('/api/auth/decks');
                if (user.value?.id !== accountId) return [];
                if (userVersion !== requestUserVersion || deckCacheVersion !== requestCacheVersion) {
                    return fetchDecks({force: true});
                }

                decks.value = response.data.decks || [];
                hasFetchedDecks.value = true;
                return decks.value;
            } catch (error) {
                if (user.value?.id === accountId && (userVersion !== requestUserVersion
                    || deckCacheVersion !== requestCacheVersion)) {
                    return fetchDecks({force: true});
                }
                if (user.value?.id === accountId && userVersion === requestUserVersion
                    && deckCacheVersion === requestCacheVersion) {
                    deckFetchError.value = true;
                    console.error('Failed to fetch decks:', error);
                }
                return [];
            } finally {
                if (decksRequest?.promise === promise) decksRequest = null;
            }
        })();
        decksRequest = {
            accountId,
            userVersion: requestUserVersion,
            cacheVersion: requestCacheVersion,
            promise,
        };
        return promise;
    };

    return {
        user,
        setUser,
        clearUser,
        fetchCurrentUser,
        hasFetchedCurrentUser,
        decks,
        hasFetchedDecks,
        deckFetchError,
        fetchDecks,
        invalidateDecks,
        isSuperuser,
        isAdmin,
        isStudent,
        isUser,
        highestRole
    };
});
