<script setup>
import {computed} from 'vue';
import {useRoute} from 'vue-router';

const route = useRoute();
const completionParams = computed(() => new URLSearchParams(String(route.hash || '').replace(/^#/, '')));
const messageKey = computed(() => {
    if (completionParams.value.has('handoff')) {
        return 'pages.auth.native-oauth.handoff';
    }

    const outcomeKeys = {
        cancelled: 'pages.auth.native-oauth.cancelled',
        'no-account': 'pages.auth.native-oauth.no-account',
        'email-unverified': 'pages.auth.native-oauth.email-unverified',
        'account-conflict': 'pages.auth.native-oauth.account-conflict',
        'already-linked': 'pages.auth.native-oauth.already-linked',
        'invalid-state': 'pages.auth.native-oauth.invalid-state',
        failed: 'pages.auth.native-oauth.failed',
    };

    return outcomeKeys[completionParams.value.get('outcome')] || 'pages.auth.native-oauth.handoff';
});
</script>

<template>
    <main id="app-body" class="native-oauth-complete">
        <h1>{{ $t('pages.auth.native-oauth.title') }}</h1>
        <p>{{ $t(messageKey) }}</p>
        <RouterLink :to="{name: 'homepage'}">{{ $t('pages.auth.native-oauth.return-home') }}</RouterLink>
    </main>
</template>

<style scoped lang="scss">
.native-oauth-complete {
    display: grid;
    justify-items: center;
    gap: 1.6rem;
    max-width: 64rem;
    margin: 8rem auto;
    padding: 3.2rem;
    text-align: center;

    h1 {
        color: var(--color-dark-primary);
        font-family: var(--head-font);
        font-size: 4.8rem;
    }

    p {
        font-size: 1.8rem;
    }
}
</style>
