# On the phone

firedial.org/mobile shows what is synced, read-only.

| Spark | Labels | URL                      |
| ----- | ------ | ------------------------ |
| Alpha | news   |                          |
| Beta  | web    |                          |
| Gamma |        |                          |
| Notes |        | file:///home/me/note.txt |

## Signing in

| Rule | Given                               | Do                                 | Then                                                                                                                                                    |
| ---- | ----------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1   |                                     | open the page                      | the buttons are `Sign in with Google Drive`, `Sign in with OneDrive`; no cloud was asked                                                                |
| P2   | the page is open                    | tap `Sign in with Google Drive`    | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Synced just now`; the page's URL holds no token                                        |
| P3   | the page is open                    | tap `Sign in with OneDrive`        | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Synced just now`; the page's URL holds no token                                        |
| P4   |                                     | open the page with a made-up token | the buttons are `Sign in with Google Drive`, `Sign in with OneDrive`; the page says `Sign-in failed`; no cloud was asked; the page's URL holds no token |
| P5   | nothing is synced; the page is open | tap `Sign in with Google Drive`    | the page says `Nothing synced yet: turn on Sync in FireDial on your computer`; the buttons are `Sign out`                                               |

## The sparks

| Rule | Given                 | Do                    | Then                                                                                                             |
| ---- | --------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| P6   | signed in             | tap the spark `Beta`  | the tab goes to `https://beta.example/`                                                                          |
| P7   | signed in             | tap the spark `Notes` | the page is still there; it says `URL copied: paste it in the address bar`; copied is `file:///home/me/note.txt` |
| P8   | signed in             | type `bet`            | the sparks are `Beta`                                                                                            |
| P9   | signed in             | type `NEWS`           | the sparks are `Alpha`                                                                                           |
| P10  | signed in             | type `gamma.example`  | the sparks are `Gamma`                                                                                           |
| P11  | signed in             | type `zzz`            | the sparks are nothing; the page says `No matches`                                                               |
| P12  | signed in; type `bet` | tap `Clear`           | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`                                                                 |

## Staying up to date

| Rule | Given                                                                      | Do                     | Then                                                                                                                  |
| ---- | -------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| P13  | signed in; `Delta` is all that is synced                                   | open the page          | the sparks are `Delta`; the status is `Synced just now`; nobody was asked to sign in                                  |
| P14  | signed in; there is no connection                                          | open the page          | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Offline`; the previews are there                     |
| P15  | signed in; there is no connection; open the page                           | the connection is back | the status is `Synced just now`                                                                                       |
| P16  | signed in; the access ran out                                              | open the page          | the status is `Synced just now`; nobody was asked to sign in                                                          |
| P17  | signed in; the access ran out; the cloud asks for a sign-in                | open the page          | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Paused`; the buttons are `Sign out`, `Sign in again` |
| P18  | signed in; the access ran out; the cloud asks for a sign-in; open the page | tap `Sign in again`    | the status is `Synced just now`; the buttons are `Sign out`                                                           |
| P19  | signed in; what is synced can't be read                                    | open the page          | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Sync failed`                                         |
| P20  | signed in; nothing is synced                                               | open the page          | the sparks are nothing; the page says `Nothing synced yet: turn on Sync in FireDial on your computer`                 |

## Signing out

| Rule | Given     | Do             | Then                                                                                                                                        |
| ---- | --------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| P21  | signed in | tap `Sign out` | the buttons are `Sign in with Google Drive`, `Sign in with OneDrive`; nothing is left on the phone; the access was not taken back at Google |
