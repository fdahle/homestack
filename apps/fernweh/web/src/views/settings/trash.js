import { ref } from 'vue'
import { useMarkersStore } from '../../stores/markers.js'

// The trash, shared by the settings list (how many) and its page (restore, delete for good)
export const trash = ref(null)

export async function loadTrash() {
  trash.value = await useMarkersStore().fetchTrash()
}
