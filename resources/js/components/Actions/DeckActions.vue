<script setup>
import {computed, ref} from "vue";
import {useUserStore} from "../../stores/UserStore.js";
import ContextActions from "./ContextActions.vue";
import AppTooltip from "../AppTooltip.vue";
import {useDeck} from "../../composables/decks/useDeck.js";
import {useRoute} from "vue-router";

const UserStore = useUserStore();
const currentRoute = useRoute();

const props = defineProps({
    model: Object,
});

const isAuthor = computed(() => {
    return UserStore.user?.id === props.model.author.id;
})

const {deleteDeck, copyDeck, copyLink} = useDeck();

const exportDeck = async () => {
    try {
        const {data} = await axios.post(`/api/decks/${props.model.id}/export`, {}, {
            responseType: 'blob',
        });
        const url = URL.createObjectURL(data);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${props.model.name || 'deck'}.csv`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        console.error('Deck Export Failed', error);
    }
};

const shareDeck = (event) => {
    event.preventDefault();

    copyLink(props.model);
};

const tooltip = ref(null);
</script>

<template>
    <ContextActions v-slot="{ closeMenu }">
        <RouterLink v-if="currentRoute.name !== 'decks.show'"
            :to="{ name: 'decks.show', params: { deck: model.id } }" role="menuitem" tabindex="-1">
            {{ $t('actions.common.view', { model: $t('actions.models.deck') }) }}
        </RouterLink>
        <template v-if="UserStore.user?.is_verified && (isAuthor || UserStore.isAdmin)">
            <RouterLink :to="{ name: 'deck-master.build', params: { deck: model.id } }" role="menuitem" tabindex="-1">
                {{ $t('actions.common.edit', { model: $t('actions.models.deck') }) }}
            </RouterLink>
            <button @click="deleteDeck(model)" role="menuitem" tabindex="-1">
                {{ $t('actions.common.delete', { model: $t('actions.models.deck') }) }}
            </button>
        </template>

        <template v-if="UserStore.user?.is_verified">
            <RouterLink :to="model.terms_count > 0 ? { name: 'deck-master.study', params: { deck: model.id } } : '#'" role="menuitem"
                  tabindex="-1"
                  :class="{'disabled': model.terms_count < 1}"
                  @mousemove="model.terms_count < 1 && tooltip.showTooltip($t('actions.deck.empty'), $event);"
                  @mouseleave="model.terms_count < 1 && tooltip.hideTooltip()"
            >
                {{ $t('actions.deck.study') }}
            </RouterLink>
            <template v-if="UserStore.isStudent">
                <RouterLink v-if="model.lesson" :to="{ name: 'lessons.show', params: { lesson: model.lesson.global_position } }" role="menuitem" tabindex="-1">
                    {{ $t('actions.common.view', { model: $t('actions.models.lesson') }) }}
                </RouterLink>
                <RouterLink :to="{
                    name: 'scores.history',
                    params: {
                        scorable_type: 'deck',
                        scorable_id: model.id
                    }
                }" role="menuitem" tabindex="-1">
                    {{ $t('actions.common.view-scores') }}
                </RouterLink>
            </template>
            <button type="button" @click="copyDeck(model)" role="menuitem" tabindex="-1">
                {{ $t('actions.common.copy', { model: $t('actions.models.deck') }) }}
            </button>
            <button type="button" @click="shareDeck" role="menuitem" tabindex="-1">
                {{ $t('actions.deck.share-link') }}
            </button>
            <button type="button" @click="exportDeck" role="menuitem" tabindex="-1">
                {{ $t('actions.deck.export-csv') }}
            </button>
        </template>
    </ContextActions>
    <AppTooltip ref="tooltip"/>
</template>
