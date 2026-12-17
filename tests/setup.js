import { config } from '@vue/test-utils'
import SkeletonList from '../src/components/SkeletonList.vue'

// Pages use the globally registered skeleton component in src/main.js. Register
// the same component for isolated mounts so tests render the real markup.
config.global.components = {
  ...config.global.components,
  SkeletonList,
}
