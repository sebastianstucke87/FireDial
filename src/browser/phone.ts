// Firefox for Android has no new tab page, bookmarks, menus or sign-in for extensions. So FireDial there is its phone
// page (src/mobile): the button among the extensions opens it, and nothing else of FireDial runs.

export const PHONE_PAGE = 'https://firedial.org/mobile/'

interface PhoneApi {
  action: {
    onClicked: { addListener(listener: () => void): void }
    setTitle(details: { title: string }): Promise<void> | void
  }
  runtime: { onStartup: { addListener(listener: () => void): void } }
  tabs: { create(properties: { url: string }): Promise<unknown> }
}

// Told by what is missing, known at once: the listeners must be there before the first wait.
export function isPhone(api: object): boolean {
  return Reflect.get(api, 'bookmarks') === undefined
}

// The manifest names the button for the computer, where it adds the page. Firefox forgets another name when it closes.
export function startOnPhone(api: PhoneApi): void {
  const nameButton = (): void => void api.action.setTitle({ title: 'FireDial' })
  api.action.onClicked.addListener(() => void api.tabs.create({ url: PHONE_PAGE }))
  api.runtime.onStartup.addListener(nameButton)
  nameButton()
}
