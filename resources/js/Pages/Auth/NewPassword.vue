<script setup>
import {useForm} from '../../composables/useForm.js';
import {useUserStore} from '../../stores/UserStore.js';
import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {Capacitor} from '@capacitor/core';
import {storeNativeAuthToken} from '../../http.js';
import {useNotifier} from '../../composables/useNotifier.js';

const router = useRouter();
const route = useRoute();
const Notifier = useNotifier();
const UserStore = useUserStore();

const props = defineProps({
    token: {
        type: String,
        default: '',
    },
    email: {
        type: String,
        default: '',
    },
});

const {
    form,
    errors,
    clearErrors,
    setErrors,
    payload,
} = useForm({
    token: props.token || '',
    email: props.email || '',
    password: '',
    password_confirmation: '',
});
const processing = ref(false);
const checkingResetLink = ref(false);
const resetLinkValid = ref(false);
const isResetRoute = computed(() => route.name === 'password.reset');

let resetLinkCheckId = 0;
const resetLinkRetry = ref(0);
const retryResetLinkCheck = () => {
    if (isResetRoute.value) resetLinkRetry.value++;
};
window.addEventListener('online', retryResetLinkCheck);
onBeforeUnmount(() => window.removeEventListener('online', retryResetLinkCheck));

const returnHome = async (signedIn = false) => {
    Notifier.notify({
        key: signedIn ? 'pages.home.notifications.signed-in' : 'pages.users.new-password.notifications.reset-link-invalid',
        type: signedIn ? 'info' : 'warning',
    });

    try {
        await router.replace({name: 'homepage'});
    } catch (error) {
        console.error('Could not leave the password reset page:', error);
    }
};

watch(() => [route.name, props.token, props.email, resetLinkRetry.value], async ([routeName, token, email]) => {
    const checkId = ++resetLinkCheckId;

    if (routeName !== 'password.reset') {
        checkingResetLink.value = false;
        resetLinkValid.value = true;
        return;
    }

    form.token = token || '';
    form.email = email || '';
    checkingResetLink.value = true;
    resetLinkValid.value = false;

    try {
        await UserStore.fetchCurrentUser();
        if (checkId !== resetLinkCheckId) return;
        if (UserStore.user) {
            await returnHome(true);
            return;
        }

        const {data} = await axios.post('/api/auth/reset-password/validate', {
            token: form.token,
            email: form.email,
        });

        if (checkId !== resetLinkCheckId) {
            return;
        }

        if (!data.valid) {
            await returnHome();
            return;
        }

        resetLinkValid.value = true;
    } catch (error) {
        if (checkId !== resetLinkCheckId) {
            return;
        }

        if (isResetRoute.value && error?.response?.status === 409) {
            await returnHome(true);
            return;
        }

        if (error?.response?.status === 422) {
            await returnHome();
        } else {
            console.error('Could not verify the password reset link:', error);
            Notifier.notify({
                key: 'pages.users.new-password.notifications.reset-link-check-failed',
                type: 'error',
            });
        }
    } finally {
        if (checkId === resetLinkCheckId) {
            checkingResetLink.value = false;
        }
    }
}, {immediate: true});

const setNewPassword = async () => {
    processing.value = true;
    clearErrors();

    try {
        const {data} = isResetRoute.value
            ? await axios.post('/api/auth/reset-password', payload())
            : await axios.patch('/api/auth/change-password', payload());

        if (data.success) {
            if (Capacitor.isNativePlatform() && isResetRoute.value) {
                await storeNativeAuthToken(data.token);
                UserStore.setUser(data.user);
            } else if (!UserStore.user) {
                const {data: authData} = await axios.get('/api/auth/user');
                UserStore.setUser(authData.user);
            }

            try {
                await router.push({
                    name: 'users.show',
                    params: {user: UserStore.user.username},
                });
            } catch (navigationError) {
                console.error('Password was set, but the profile page could not be opened:', navigationError);
            }

            Notifier.notify({
                key: 'pages.users.new-password.notifications.password-set-success',
            });
        }

    } catch (error) {
        if (isResetRoute.value && error?.response?.status === 409) {
            await returnHome(true);
            return;
        }

        if (error?.response?.status === 422) {
            const validationErrors = error.response.data.errors ?? {};

            if (isResetRoute.value && validationErrors.token) {
                await returnHome();
                return;
            }

            setErrors(validationErrors);
        }
        Notifier.notify({
            key: 'pages.users.new-password.notifications.password-set-failure',
        });

    } finally {
        processing.value = false;
    }
};

const isValidRequest = computed(() => {
    return form.password.length >= 8
        && form.password_confirmation
        && (!isResetRoute.value || (resetLinkValid.value && !checkingResetLink.value));
});
</script>
<template>
    <div id="app-body">
        <div v-if="!isResetRoute || resetLinkValid" class="window-container">
            <div class="window-section-head">
                <h1>{{ $t('pages.users.new-password.title') }}</h1>
            </div>

            <form @submit.prevent="setNewPassword">
                <div class="form-body">
                    <div class="field-item">
                        <label>{{ $t('user.fields.password') }}</label>
                        <div class="field-input">
                            <input type="password" autocomplete="new-password"
                                   v-model="form.password" placeholder="Lenin1917!" required>
                            <div class="field-chars"
                                 :class="{'invalid': form.password.length < 8}"
                                 v-text="form.password.length + `/8`"
                            />
                        </div>
                        <div v-if="errors.password" v-text="errors.password" class="field-error"/>
                    </div>
                    <div class="field-item">
                        <label>{{ $t('user.fields.confirm-password') }}</label>
                        <div class="field-input">
                            <input type="password" autocomplete="new-password"
                                   v-model="form.password_confirmation" placeholder="Lenin1917!"
                                   required>
                            <div class="field-chars"
                                 :class="{'invalid': form.password_confirmation.length < 8}"
                                 v-text="form.password_confirmation.length + `/8`"
                            />
                        </div>
                    </div>
                </div>
                <div class="window-footer">
                    <button type="submit" :disabled="processing || !isValidRequest">
                        {{ $t('pages.users.new-password.set-password') }}
                    </button>
                </div>
            </form>
        </div>
    </div>
</template>
