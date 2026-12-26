# Menus and questions

A menu is what a right-click opens. (off) marks an entry that can't be picked. A question has a "!" and a
checkbox when the control that asks it has a "!"; else it is plain.

| Spark | Labels    |
| ----- | --------- |
| Alpha | news      |
| Beta  | web       |
| Gamma | news, web |
| Delta |           |

| View |
| ---- |
| news |
| Mine |

## Which entries a menu has

| Rule | Given                             | Do                                                              | Then                                                                                                                                          |
| ---- | --------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| M1   |                                   | right-click the spark `Alpha`                                   | the menu is `Open in new tab`, `Edit spark`, `Refresh preview`, `Clear preview (off)`, `Copy URL`, `Delete`                                   |
| M2   | Edit is on                        | right-click the spark `Alpha`                                   | the menu is `Open in new tab`, `Edit spark`, `Edit labels`, `Add view`, `Refresh preview`, `Clear preview (off)`, `Delete`                    |
| M3   | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta` | the menu is `Open in new tabs`, `Edit labels`, `Add view`, `Refresh previews`, `Clear previews (off)`, `Delete 2`                             |
| M4   | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Beta`  | the menu is `Open in new tab`, `Edit spark`, `Edit labels`, `Add view`, `Refresh preview`, `Clear preview (off)`, `Delete`; marked are `Beta` |
| M5   |                                   | right-click the view `news`                                     | the menu is `Open all`, `Edit view`, `Delete`                                                                                                 |
| M6   |                                   | right-click the view `Mine`                                     | the menu is `Open all (off)`, `Edit view`, `Delete`                                                                                           |
| M7   | the labels are listed             | right-click the label `web`                                     | the menu is `Open all`, `Edit label`, `Add view`, `Delete`                                                                                    |
| M8   | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`      | the menu is `Open all`, `Add view`, `Delete 2`                                                                                                |

## What the entries do

| Rule | Given                             | Do                                                                                                              | Then                                                                 |
| ---- | --------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| M9   |                                   | right-click the spark `Alpha`; pick `Open in new tab`                                                           | tabs open of `Alpha`                                                 |
| M10  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Open in new tabs`                        | tabs open of `Alpha`, `Delta`                                        |
| M11  | the labels are listed             | right-click the label `web`; pick `Open all`                                                                    | tabs open of `Beta`, `Gamma`                                         |
| M12  | Edit is on                        | right-click the spark `Delta`; pick `Edit labels`; give the label `fun`                                         | `Delta` has the labels `fun`                                         |
| M13  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Edit labels`; give the label `fun`; undo | `Alpha` has the labels `news`; `Delta` has the labels nothing        |
| M14  | Edit is on                        | right-click the spark `Delta`; pick `Add view`; name it `Work`                                                  | the list is `news`, `Mine`, `Work`; `Work` is open; it shows `Delta` |
| M15  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Add view`; name it `Work`                | `Work` is open; it shows `Alpha`, `Delta`                            |
| M16  | Edit is on                        | right-click the spark `Delta`; pick `Add view`; name it `Work`; undo; undo                                      | the list is `news`, `Mine`; `Delta` has the labels nothing           |
| M17  | the labels are listed             | right-click the label `web`; pick `Add view`; list the views; open `web`                                        | the list is `news`, `Mine`, `web`; it shows `Beta`, `Gamma`          |
| M18  | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`; pick `Add view`                                     | the open view shows `Alpha`, `Beta`, `Gamma`                         |

## Deleting from a menu

| Rule | Given                             | Do                                                                                                | Then                                                                               |
| ---- | --------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| M19  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Delete 2`                  | no dialog; the sparks are `Beta`, `Gamma`                                          |
| M20  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Delete 2`; undo            | the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`                                   |
| M21  | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`; pick `Delete 2`                       | no dialog; there is no label `web`; `Gamma` has the labels nothing                 |
| M22  | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`; pick `Delete 2`; undo                 | `Gamma` has the labels `news`, `web`                                               |
| M23  | Edit is on                        | mark the views `news`, `Mine`; right-click the view `Mine`; pick `Delete 2`                       | the question is plain, its button reads `Delete views`; the list is `news`, `Mine` |
| M24  | Edit is on                        | mark the views `news`, `Mine`; right-click the view `Mine`; pick `Delete 2`; click `Delete views` | the list is nothing; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`              |
| M25  |                                   | right-click the view `news`; pick `Delete`; click Cancel in the question                          | no dialog; nothing changed                                                         |
| M26  |                                   | right-click the view `news`; pick `Delete`; press Esc                                             | no dialog; nothing changed                                                         |

## Controls with a "!"

`Delete from Google Drive` shows only with sync on; its rule shows the button without it.

| Rule | Given                                           | Do                                           | Then                                                                                                                                      |
| ---- | ----------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| M27  | Edit is on                                      |                                              | the controls with a "!" are `Merge`, `Delete from Google Drive`, `Restore`, `Load examples`, `Reset settings`, `Delete all`, `Start over` |
| M28  | Edit is on                                      | use the control `Restore`                    | the question has a "!", its button reads `Restore`; Cancel and Esc change nothing                                                         |
| M29  | Edit is on                                      | use the control `Load examples`              | the question has a "!", its button reads `Load examples`; Cancel and Esc change nothing                                                   |
| M30  | Edit is on                                      | use the control `Reset settings`             | the question has a "!", its button reads `Reset settings`; Cancel and Esc change nothing                                                  |
| M31  | Edit is on                                      | use the control `Delete all`                 | the question has a "!", its button reads `Delete all`; Cancel and Esc change nothing                                                      |
| M32  | Edit is on                                      | use the control `Start over`                 | the question has a "!", its button reads `Start over`; Cancel and Esc change nothing                                                      |
| M33  | two sparks share a URL; Edit is on              | use the control `Merge`                      | the question has a "!", its button reads `Merge`; Cancel and Esc change nothing                                                           |
| M34  | sync looks on; Edit is on                       | use the control `Delete from Google Drive`   | the question has a "!", its button reads `Delete from Google Drive`; Cancel and Esc change nothing                                        |
| M35  | 15 sparks have the label `many`; `many` is open | right-click the view `many`; pick `Open all` | the question is plain, its button reads `Open`; Cancel and Esc change nothing; no tab opens                                               |
| M36  | sync looks on; Edit is on                       | use the control `Stop sync`                  | the question is plain, its button reads `Stop sync`; Cancel and Esc change nothing                                                        |
