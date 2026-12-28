// Opens a sign-in page in a hidden frame. It comes back to this page inside the frame, which hands
// what it came back with to the page around it (see handUp).

const TIMEOUT = 10_000 // ms: no answer means the browser keeps the frame from signing in

export function visitInFrame(url: string, timeout = TIMEOUT): Promise<string> {
  const frame = document.createElement('iframe')
  frame.hidden = true
  return new Promise<string>((resolve, reject) => {
    const listener = ({ origin, source, data }: MessageEvent<unknown>): void => {
      if (origin !== location.origin || source !== frame.contentWindow || typeof data !== 'string') return
      finish()
      resolve(data)
    }
    const timer = setTimeout(() => {
      finish()
      reject(new Error('No answer from the hidden frame'))
    }, timeout)
    const finish = (): void => {
      clearTimeout(timer)
      removeEventListener('message', listener)
      frame.remove()
    }
    addEventListener('message', listener)
    frame.src = url
    document.body.append(frame)
  })
}

// true: this page is the one in the frame, and has nothing else to do. Only a page of firedial.org hears it.
export function handUp(): boolean {
  if (window.parent === window) return false
  window.parent.postMessage(location.hash.slice(1), location.origin)
  return true
}
