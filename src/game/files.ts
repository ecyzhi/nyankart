import type { Group } from 'three'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export const url = (path: string) => import.meta.env.BASE_URL + path

async function get(path: string) {
  const answer = await fetch(url(path))
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`)
  return answer
}
export const json = async <T>(path: string): Promise<T> => (await get(path)).json()
export const bytes = async (path: string) => (await get(path)).arrayBuffer()

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
export const model = async (path: string): Promise<Group> => (await loader.loadAsync(url(path))).scene
