const monitoredChannels = new WeakMap();

function attachMonitor(channel, pusher) {
    const state = {
        channel,
        pusher,
        references: 0,
        retries: 0,
        timer: null,
        active: true,
        onSubscriptionError: null,
        onSubscriptionSucceeded: null,
        onConnectionState: null,
    };

    const scheduleRetry = (delay) => {
        clearTimeout(state.timer);
        state.timer = setTimeout(() => {
            state.timer = null;
            if (!state.active || channel.subscribed || channel.subscriptionPending) return;
            if (pusher.connection.state === 'connected') {
                pusher.subscribe(channel.name);
            }
        }, delay);
    };

    state.onSubscriptionError = error => {
        console.warn('Private channel subscription failed:', error?.status ?? error?.type ?? 'unknown');
        if (state.retries >= 3) return;
        scheduleRetry(1000 * (2 ** state.retries));
        state.retries++;
    };
    state.onSubscriptionSucceeded = () => {
        clearTimeout(state.timer);
        state.timer = null;
        state.retries = 0;
    };
    state.onConnectionState = ({current}) => {
        if (current === 'connected' && !channel.subscribed && !channel.subscriptionPending && state.retries > 0) {
            scheduleRetry(250);
        }
    };

    channel.bind('pusher:subscription_error', state.onSubscriptionError);
    channel.bind('pusher:subscription_succeeded', state.onSubscriptionSucceeded);
    pusher.connection.bind('state_change', state.onConnectionState);

    return state;
}

export function monitorPrivateChannelSubscription(channel, pusher) {
    if (!channel || !pusher) return {retryNow() {}, release() {}};

    let state = monitoredChannels.get(channel);
    if (!state) {
        state = attachMonitor(channel, pusher);
        monitoredChannels.set(channel, state);
    }
    state.references++;

    let released = false;
    return {
        retryNow() {
            if (!released && state.active && !channel.subscribed && !channel.subscriptionPending) {
                state.retries = 0;
                clearTimeout(state.timer);
                state.timer = setTimeout(() => {
                    state.timer = null;
                    if (state.active && !channel.subscribed && !channel.subscriptionPending
                        && pusher.connection.state === 'connected') {
                        pusher.subscribe(channel.name);
                    }
                }, 250);
            }
        },
        release() {
            if (released) return;
            released = true;
            state.references--;
            if (state.references > 0) return;

            state.active = false;
            clearTimeout(state.timer);
            channel.unbind('pusher:subscription_error', state.onSubscriptionError);
            channel.unbind('pusher:subscription_succeeded', state.onSubscriptionSucceeded);
            pusher.connection.unbind('state_change', state.onConnectionState);
            monitoredChannels.delete(channel);
        },
    };
}
