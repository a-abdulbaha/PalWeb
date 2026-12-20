import { ref, computed, onMounted, onUnmounted } from 'vue'

export function useConnectionStatus(echoInstance) {
    const browserOnline = ref(navigator.onLine)
    const socketConnected = ref(false)
    let connection = null
    let handleStateChange = null

    const updateBrowserStatus = () => {
        browserOnline.value = navigator.onLine
    }

    const setupSocketListeners = () => {
        if (!echoInstance?.connector || !echoInstance.connector.pusher) {
            return
        }

        connection = echoInstance.connector.pusher.connection

        handleStateChange = ({ current }) => {
            socketConnected.value = current === 'connected'
        }

        connection.bind('state_change', handleStateChange)

        socketConnected.value = connection.state === 'connected'
    }

    const status = computed(() => {
        if (!browserOnline.value) return 'offline'
        if (!socketConnected.value) return 'connecting'
        return 'online'
    })

    onMounted(() => {
        window.addEventListener('online', updateBrowserStatus)
        window.addEventListener('offline', updateBrowserStatus)
        setupSocketListeners()
    })

    onUnmounted(() => {
        window.removeEventListener('online', updateBrowserStatus)
        window.removeEventListener('offline', updateBrowserStatus)
        if (connection && handleStateChange) {
            connection.unbind('state_change', handleStateChange)
        }
        connection = null
        handleStateChange = null
    })

    return {
        status,
        browserOnline,
        socketConnected
    }
}
