# On the phone

firedial.org/mobile shows what is synced, read-only.

| Spark | Labels | URL                      |
| ----- | ------ | ------------------------ |
| Alpha | news   |                          |
| Beta  | web    |                          |
| Gamma |        |                          |
| Notes |        | file:///home/me/note.txt |

| View  |
| ----- |
| web   |
| Later |

## Signing in

| Rule | Given                               | Do                                 | Then                                                                                                                                                    |
| ---- | ----------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1   |                                     | open the page                      | the buttons are `Sign in with Google Drive`, `Sign in with OneDrive`; no cloud was asked                                                                |
| P2   | the page is open                    | tap `Sign in with Google Drive`    | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Synced just now`; the page's URL holds no token                                        |
| P3   | the page is open                    | tap `Sign in with OneDrive`        | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Synced just now`; the page's URL holds no token                                        |
| P4   |                                     | open the page with a made-up token | the buttons are `Sign in with Google Drive`, `Sign in with OneDrive`; the page says `Sign-in failed`; no cloud was asked; the page's URL holds no token |
| P5   | nothing is synced; the page is open | tap `Sign in with Google Drive`    | the page says `Nothing synced yet: turn on Sync in FireDial on your computer`; the buttons are nothing; the account menu offers `Sync now`, `Sign out`  |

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

| Rule | Given                                                                      | Do                     | Then                                                                                                                                                                       |
| ---- | -------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P13  | signed in; `Delta` is all that is synced                                   | open the page          | the sparks are `Delta`; the status is `Synced just now`; nobody was asked to sign in                                                                                       |
| P14  | signed in with previews; there is no connection                            | open the page          | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Offline`; the previews are there                                                                          |
| P15  | signed in; there is no connection; open the page                           | the connection is back | the status is `Synced just now`                                                                                                                                            |
| P16  | signed in; the access ran out                                              | open the page          | the status is `Synced just now`; nobody was asked to sign in                                                                                                               |
| P17  | signed in; the access ran out; the cloud asks for a sign-in                | open the page          | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Paused`; the buttons are `Sign in again`; the account menu offers `Sync now`, `Show previews`, `Sign out` |
| P18  | signed in; the access ran out; the cloud asks for a sign-in; open the page | tap `Sign in again`    | the status is `Synced just now`; the buttons are nothing                                                                                                                   |
| P19  | signed in; what is synced can't be read                                    | open the page          | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the status is `Sync failed`                                                                                              |
| P20  | signed in; nothing is synced                                               | open the page          | the sparks are nothing; the page says `Nothing synced yet: turn on Sync in FireDial on your computer`                                                                      |

## Signing out

| Rule | Given     | Do                                    | Then                                                                                                                                        |
| ---- | --------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| P21  | signed in | open the account menu; tap `Sign out` | the buttons are `Sign in with Google Drive`, `Sign in with OneDrive`; nothing is left on the phone; the access was not taken back at Google |

## Views and labels

| Rule | Given                                                           | Do                                       | Then                                                                                                      |
| ---- | --------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| P22  | signed in                                                       | open the view list                       | the views listed are `All`, `web`, `Later`; the labels listed are `Later`, `news`, `web`; `All` is picked |
| P23  | signed in                                                       | pick the label `news`                    | the sparks are `Alpha`; the view button is `View: news`; the view list is closed                          |
| P24  | signed in                                                       | pick the view `web`; pick the view `All` | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the view button is `View: All`                          |
| P25  | signed in                                                       | pick the view `web`                      | the sparks are `Beta`; the view button is `View: web`                                                     |
| P26  | signed in                                                       | pick the view `Later`                    | the sparks are nothing; the page says `No sparks`                                                         |
| P27  | signed in; pick the label `news`                                | type `bet`                               | the sparks are `Beta`                                                                                     |
| P28  | signed in; pick the label `news`                                | open the page                            | the sparks are `Alpha`; the view button is `View: news`                                                   |
| P29  | signed in; pick the label `news`; `Delta` is all that is synced | open the page                            | the sparks are `Delta`; the view button is `View: All`                                                    |
| P30  | signed in                                                       | open the view list; tap outside          | the view list is closed                                                                                   |
| P31  | signed in                                                       | open the view list; press `Escape`       | the view list is closed                                                                                   |

## The account menu

| Rule | Given                                                                                    | Do                                         | Then                                                                                                                                              |
| ---- | ---------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| P32  | signed in                                                                                | open the account menu                      | the account button is `Synced just now`; the account menu says `Synced just now`; the account menu offers `Sync now`, `Show previews`, `Sign out` |
| P33  | signed in; there is no connection                                                        | open the page                              | the account button is `Offline`                                                                                                                   |
| P34  | signed in                                                                                | open the account menu; tap outside         | the account menu is closed                                                                                                                        |
| P35  | signed in                                                                                | open the account menu; press `Escape`      | the account menu is closed                                                                                                                        |
| P36  | signed in; `Delta` is all that is synced                                                 | open the account menu; tap `Sync now`      | the sparks are `Delta`; the account menu says `Synced just now`                                                                                   |
| P37  | signed in; there is no connection                                                        | open the account menu; tap `Sync now`      | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the account menu says `Offline`                                                                 |
| P38  | signed in; the access ran out; the cloud asks for a sign-in                              | open the account menu; tap `Sync now`      | the account menu says `Paused`; the buttons are `Sync now`, `Show previews`, `Sign out`, `Sign in again`; the page is still there                 |
| P39  | signed in; what is synced can't be read                                                  | open the account menu; tap `Sync now`      | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the account menu says `Sync failed`                                                             |
| P50  | signed in                                                                                | open the page                              | no preview is there; the account menu offers `Sync now`, `Show previews`, `Sign out`                                                              |
| P51  | signed in; open the account menu; tap `Show previews`                                    | open the page                              | the previews are there; the account menu offers `Sync now`, `Hide previews`, `Sign out`                                                           |
| P52  | signed in with previews; open the account menu                                           | tap `Hide previews`                        | no preview is there; the account menu offers `Sync now`, `Show previews`, `Sign out`                                                              |
| P53  | signed in with previews; open the account menu; tap `Hide previews`                      | open the page                              | no preview is there                                                                                                                               |
| P54  | FireDial shows icons for previews; signed in                                             | open the account menu; tap `Show previews` | the previews are there                                                                                                                            |
| P55  | signed in with previews; the access ran out; the cloud asks for a sign-in; open the page | tap `Sign in again`                        | the status is `Synced just now`; the previews are there                                                                                           |

## Until the first sparks are there

| Rule | Given                                                                                                         | Do                              | Then                                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| P40  | the cloud doesn't answer yet; the page is open                                                                | tap `Sign in with Google Drive` | the skeletons are there; the sparks are nothing; the heading is nothing                                                       |
| P41  | the cloud doesn't answer yet; the page is open; tap `Sign in with Google Drive`                               | the cloud answers               | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the skeletons are gone                                                      |
| P42  | nothing is synced; the cloud doesn't answer yet; the page is open; tap `Sign in with Google Drive`            | the cloud answers               | the page says `Nothing synced yet: turn on Sync in FireDial on your computer`; the skeletons are gone; the heading is nothing |
| P43  | what is synced can't be read; the cloud doesn't answer yet; the page is open; tap `Sign in with Google Drive` | the cloud answers               | the status is `Sync failed`; the skeletons are gone                                                                           |
| P44  | the cloud doesn't answer yet; the page is open; tap `Sign in with Google Drive`                               | the connection is lost          | the status is `Offline`; the skeletons are gone                                                                               |
| P45  | signed in; the cloud doesn't answer yet                                                                       | open the page                   | the sparks are `Alpha`, `Beta`, `Gamma`, `Notes`; the skeletons are gone                                                      |

## The open view's name

| Rule | Given                                      | Do                    | Then                   |
| ---- | ------------------------------------------ | --------------------- | ---------------------- |
| P46  | signed in                                  | open the page         | the heading is `All`   |
| P47  | signed in                                  | pick the label `news` | the heading is `news`  |
| P48  | signed in; pick the view `web`             | type `bet`            | the heading is nothing |
| P49  | signed in; pick the view `web`; type `bet` | tap `Clear`           | the heading is `web`   |
