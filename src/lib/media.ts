/** Gets a photo or video ready: a small preview picture, and its length. */
export interface Prepared {
  thumb?: Blob
  seconds?: number
}

const MAX = 480

function draw(src: CanvasImageSource, w: number, h: number): Promise<Blob | undefined> {
  const k = Math.min(1, MAX / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * k))
  c.height = Math.max(1, Math.round(h * k))
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return new Promise((r) => c.toBlob((b) => r(b ?? undefined), 'image/jpeg', 0.72))
}

function videoFrame(url: string): Promise<Prepared> {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    const seconds = () => (Number.isFinite(v.duration) && v.duration > 0 ? Math.max(1, Math.round(v.duration)) : undefined)
    v.onloadeddata = () => {
      v.currentTime = Math.min(0.1, (v.duration || 1) / 2)
    }
    v.onseeked = async () => resolve({ thumb: await draw(v, v.videoWidth, v.videoHeight), seconds: seconds() })
    v.onerror = () => resolve({})
    v.src = url
  })
}

/** Every step is optional: when it fails or is slow the file goes without it. */
export async function prepare(file: Blob, kind: 'image' | 'video'): Promise<Prepared> {
  const url = URL.createObjectURL(file)
  const work = async (): Promise<Prepared> => {
    if (kind === 'video') return videoFrame(url)
    const img = new Image()
    img.src = url
    await img.decode()
    return { thumb: await draw(img, img.naturalWidth, img.naturalHeight) }
  }
  try {
    return await Promise.race([work(), new Promise<Prepared>((r) => setTimeout(() => r({}), 10_000))])
  } catch {
    return {}
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** iPhones can only play AAC, so that is preferred when the browser has it. */
export function voiceFormat(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined') return null
  const all = [
    { mime: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
    { mime: 'audio/mp4', ext: 'm4a' },
    { mime: 'audio/webm;codecs=opus', ext: 'webm' },
    { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ]
  return all.find((f) => MediaRecorder.isTypeSupported(f.mime)) ?? null
}
