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

| Rule | Given                             | Do                                                                                                 | Then                                                                                                                                                      |
| ---- | --------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1   |                                   | right-click the spark `Alpha`                                                                      | the menu is `Open in new tab`, `Edit spark`, `Edit labels`, `Add view`, `Refresh preview`, `Clear preview (off)`, `Copy URL`, `Delete`                    |
| M2   | Edit is on                        | right-click the spark `Alpha`                                                                      | the menu is `Open in new tab`, `Edit spark`, `Edit labels`, `Add view`, `Refresh preview`, `Clear preview (off)`, `Copy URL`, `Delete`                    |
| M3   | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`                                    | the menu is `Open all`, `Edit labels`, `Add view`, `Refresh previews`, `Clear previews (off)`, `Delete`                                                   |
| M4   | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Beta`                                     | the menu is `Open in new tab`, `Edit spark`, `Edit labels`, `Add view`, `Refresh preview`, `Clear preview (off)`, `Copy URL`, `Delete`; marked are `Beta` |
| M5   |                                   | right-click the view `news`                                                                        | the menu is `Open all`, `Edit view`, `Delete`                                                                                                             |
| M6   |                                   | right-click the view `Mine`                                                                        | the menu is `Open all (off)`, `Edit view`, `Delete`                                                                                                       |
| M7   | the labels are listed             | right-click the label `web`                                                                        | the menu is `Open all`, `Edit label`, `Add view`, `Delete`                                                                                                |
| M8   | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`                                         | the menu is `Open all`, `Add view`, `Delete`                                                                                                              |
| M86  | Edit is on                        | right-click the view `news`                                                                        | the menu is `Open all`, `Edit view`, `Delete`; marked are `news`                                                                                          |
| M87  | the labels are listed; Edit is on | right-click the label `web`                                                                        | the menu is `Open all`, `Edit label`, `Add view`, `Delete`; marked are `web`                                                                              |
| M79  | Edit is on                        | search `e`; mark the view tile `news`; mark the label tile `web`; right-click the view tile `news` | the menu is `Open all`, `Delete`                                                                                                                          |
| M80  | Edit is on                        | search `e`; mark the view tile `news`; mark the label tile `web`; right-click the label tile `web` | the menu is `Open all`, `Delete`                                                                                                                          |

## What the entries do

| Rule | Given                                                                     | Do                                                                                                              | Then                                                                       |
| ---- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| M9   |                                                                           | right-click the spark `Alpha`; pick `Open in new tab`                                                           | tabs open of `Alpha`                                                       |
| M10  | Edit is on                                                                | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Open all`                                | tabs open of `Alpha`, `Delta`                                              |
| M11  | the labels are listed                                                     | right-click the label `web`; pick `Open all`                                                                    | tabs open of `Beta`, `Gamma`                                               |
| M12  | Edit is on                                                                | right-click the spark `Delta`; pick `Edit labels`; give the label `fun`                                         | `Delta` has the labels `fun`                                               |
| M13  | Edit is on                                                                | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Edit labels`; give the label `fun`; undo | `Alpha` has the labels `news`; `Delta` has the labels nothing              |
| M14  | Edit is on                                                                | right-click the spark `Delta`; pick `Add view`; name it `Work`                                                  | the list is `news`, `Mine`, `Work`; `Work` is open; it shows `Delta`       |
| M15  | Edit is on                                                                | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Add view`; name it `Work`                | `Work` is open; it shows `Alpha`, `Delta`                                  |
| M16  | Edit is on                                                                | right-click the spark `Delta`; pick `Add view`; name it `Work`; undo                                            | the list is `news`, `Mine`; `Delta` has the labels nothing                 |
| M17  | the labels are listed                                                     | right-click the label `web`; pick `Add view`; list the views; open `web`                                        | the list is `news`, `Mine`, `web`; it shows `Beta`, `Gamma`                |
| M18  | the labels are listed; Edit is on                                         | mark the labels `news`, `web`; right-click the label `web`; pick `Add view`                                     | the open view shows `Alpha`, `Beta`, `Gamma`                               |
| M81  | the labels are listed                                                     | right-click the label `news`; pick `Add view`; list the views                                                   | the list is `news`, `Mine`; `news` is open; it shows `Alpha`, `Gamma`      |
| M82  | add the view `news web`; `All` is open; the labels are listed; Edit is on | mark the labels `news`, `web`; click `Add view`; press Enter; list the views                                    | the list is `news`, `Mine`, `news web`, `news web 2`; `news web 2` is open |
| M88  | the labels are listed; Edit is on; `web` is open                          | click `Add view`; list the views                                                                                | the list is `news`, `Mine`, `web`; it shows `Beta`, `Gamma`                |
| M89  | the labels are listed; Edit is on                                         | mark the spark `Delta`; click `Add view`; name it `Work`; list the views                                        | the list is `news`, `Mine`, `Work`; `Work` is open; it shows `Delta`       |
| M90  | Edit is on; `news` is open                                                | click `Edit view`                                                                                               | the dialog is `Edit view`                                                  |

## Deleting from a menu

| Rule | Given                             | Do                                                                                              | Then                                                                               |
| ---- | --------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| M19  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Delete`                  | no dialog; the sparks are `Beta`, `Gamma`                                          |
| M20  | Edit is on                        | mark the sparks `Alpha`, `Delta`; right-click the spark `Delta`; pick `Delete`; undo            | the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`                                   |
| M21  | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`; pick `Delete`                       | no dialog; there is no label `web`; `Gamma` has the labels nothing                 |
| M22  | the labels are listed; Edit is on | mark the labels `news`, `web`; right-click the label `web`; pick `Delete`; undo                 | `Gamma` has the labels `news`, `web`                                               |
| M23  | Edit is on                        | mark the views `news`, `Mine`; right-click the view `Mine`; pick `Delete`                       | the question is plain, its button reads `Delete views`; the list is `news`, `Mine` |
| M24  | Edit is on                        | mark the views `news`, `Mine`; right-click the view `Mine`; pick `Delete`; click `Delete views` | the list is nothing; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`              |
| M25  |                                   | right-click the view `news`; pick `Delete`; click Cancel in the question                        | no dialog; nothing changed                                                         |
| M26  |                                   | right-click the view `news`; pick `Delete`; press Esc                                           | no dialog; nothing changed                                                         |

## A spark's menu outside Edit

| Rule | Given      | Do                                                                      | Then                                                                       |
| ---- | ---------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| M37  |            | right-click the spark `Delta`; pick `Edit labels`; give the label `fun` | `Delta` has the labels `fun`; marked are nothing; Edit is off              |
| M38  |            | right-click the spark `Delta`; pick `Edit labels`; click `Cancel`       | no dialog; nothing changed; marked are nothing; Edit is off                |
| M39  |            | right-click the spark `Delta`; pick `Add view`; name it `Work`          | `Work` is open; it shows `Delta`; marked are nothing; Edit is off          |
| M40  |            | right-click the spark `Delta`; pick `Add view`; name it `Work`; undo    | the list is `news`, `Mine`; `Delta` has the labels nothing                 |
| M41  |            | right-click the spark `Delta`; pick `Add view`; press Esc               | the list is `news`, `Mine`, `New View #1`; marked are nothing; Edit is off |
| M42  | Edit is on | right-click the spark `Delta`; pick `Add view`; press Enter; undo       | the list is `news`, `Mine`; `Delta` has the labels nothing                 |

## Sparks marked together with views or labels

| Rule | Given                             | Do                                                                                                               | Then                                                                                                                                   |
| ---- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| M43  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the spark `Delta`                                     | the menu is `Open all`, `Delete`                                                                                                       |
| M44  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the view `news`                                       | the menu is `Open all`, `Delete`                                                                                                       |
| M45  | the labels are listed; Edit is on | mark the sparks `Delta`; mark the label `web`; right-click the spark `Delta`                                     | the menu is `Open all`, `Delete`                                                                                                       |
| M46  | the labels are listed; Edit is on | mark the sparks `Delta`; mark the label `web`; right-click the label `web`                                       | the menu is `Open all`, `Delete`                                                                                                       |
| M47  | Edit is on                        | mark the sparks `Alpha`, `Delta`; mark the view `news`; right-click the view `news`; pick `Open all`             | tabs open of `Alpha`, `Gamma`, `Delta`                                                                                                 |
| M48  | the labels are listed; Edit is on | mark the sparks `Delta`; mark the label `web`; right-click the spark `Delta`; pick `Open all`                    | tabs open of `Beta`, `Gamma`, `Delta`                                                                                                  |
| M49  | the labels are listed; Edit is on | mark the sparks `Delta`; mark the label `web`; right-click the label `web`; pick `Delete`                        | no dialog; the sparks are `Alpha`, `Beta`, `Gamma`; there is no label `web`                                                            |
| M50  | the labels are listed; Edit is on | mark the sparks `Delta`; mark the label `web`; right-click the spark `Delta`; pick `Delete`; undo                | the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`; `Gamma` has the labels `news`, `web`                                                 |
| M51  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the spark `Delta`; pick `Delete`                      | the question is plain, its button reads `Delete` ; the list is `news`, `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`        |
| M52  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the view `news`; pick `Delete`; click `Delete`        | the list is `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`                                                                            |
| M53  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the view `news`; pick `Delete`; click `Delete` ; undo | the list is `news`, `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`                                                           |
| M54  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the spark `Beta`                                      | the menu is `Open in new tab`, `Edit spark`, `Edit labels`, `Add view`, `Refresh preview`, `Clear preview (off)`, `Copy URL`, `Delete` |
| M55  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the view `Mine`                                       | the menu is `Open all (off)`, `Edit view`, `Delete`                                                                                    |
| M56  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the spark `Beta`; pick `Delete`                       | no dialog; the sparks are `Alpha`, `Gamma`, `Delta`; the list is `news`, `Mine`                                                        |

## Other menus

| Rule | Given                             | Do                                                                          | Then                                                     |
| ---- | --------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------- |
| M57  | Edit is on                        | mark the views `news`, `Mine`; right-click the view `Mine`                  | the menu is `Open all`, `Delete`                         |
| M58  | Edit is on                        | mark the views `news`, `Mine`; right-click the view `Mine`; pick `Open all` | tabs open of `Alpha`, `Gamma`                            |
| M59  |                                   | right-click the page                                                        | the menu is `Add spark`, `Add view`, `Edit`              |
| M60  | Edit is on; `news` is open        | right-click the page                                                        | the menu is `Add spark`, `Add view`, `Edit view`, `Done` |
| M91  | the labels are listed             | right-click the page                                                        | the menu is `Add spark`, `Add label`, `Edit`             |
| M92  | the labels are listed; Edit is on | right-click the page                                                        | the menu is `Add spark`, `Add label`, `Done`             |
| M61  |                                   | right-click the view `All`                                                  | the menu is `Open all`                                   |

## Controls with a "!"

A "!" announces a question with a "!": the control changes or deletes a lot at once. Every control that
saves a backup first has one. What is easy to take back has none, even if it asks: `Delete` at the bottom,
`Merge` on what is marked, `Stop sync`.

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

## Adding a view and naming it is one step

A name given later is a step of its own.

| Rule | Given                             | Do                                                                                            | Then                               |
| ---- | --------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------- |
| M62  | the labels are listed; Edit is on | mark the labels `news`, `web`; click `Add view`; name it `Work`; undo; list the views         | the list is `news`, `Mine`         |
| M63  |                                   | search `alp` ; add a view from the search; name it `Work`; undo                               | the list is `news`, `Mine`         |
| M64  |                                   | add the view `Work`; undo                                                                     | the list is `news`, `Mine`         |
| M65  | Edit is on                        | right-click the spark `Delta`; pick `Add view`; name it `Work`; rename `Work` to `Play`; undo | the list is `news`, `Mine`, `Work` |

## The question when sparks go too

Marked sparks go with either button. The last number counts the other sparks of the views.

| Rule | Given      | Do                                                                                                                                         | Then                                                                                                                                            |
| ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| M66  | Edit is on | mark the sparks `Alpha`, `Delta`; mark the view `news`; right-click the view `news`; pick `Delete`                                         | it asks `Delete 1 view and 2 sparks only, or with its spark?`; the question is plain, its button reads `Delete`                                 |
| M67  | Edit is on | mark the sparks `Alpha`, `Delta`; mark the view `news`; right-click the view `news`; pick `Delete`; click `Delete`                         | the list is `Mine`; the sparks are `Beta`, `Gamma`                                                                                              |
| M68  | Edit is on | mark the sparks `Alpha`, `Delta`; mark the view `news`; right-click the view `news`; pick `Delete`; click `Delete and sparks`              | the list is `Mine`; the sparks are `Beta`                                                                                                       |
| M69  | Edit is on | mark the sparks `Alpha`, `Gamma`; mark the view `news`; right-click the view `news`; pick `Delete`                                         | it asks `Delete 1 view and 2 sparks?`; the question is plain, its button reads `Delete`                                                         |
| M70  | Edit is on | mark the sparks `Alpha`, `Gamma`; mark the view `news`; right-click the view `news`; pick `Delete`; click `Delete`                         | the list is `Mine`; the sparks are `Beta`, `Delta`                                                                                              |
| M83  | Edit is on | search `e`; mark the sparks `Delta`; mark the view tile `news`; mark the label tile `web`; click `Delete`                                  | it asks `Delete 1 view, 1 label and 1 spark only, or with its 2 sparks?`; the question is plain, its button reads `Delete`                      |
| M84  | Edit is on | search `e`; mark the sparks `Delta`; mark the view tile `news`; mark the label tile `web`; click `Delete`; click `Delete`                  | the list is `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`; `Beta` has the labels nothing; `Gamma` has the labels `news`                       |
| M85  | Edit is on | search `e`; mark the sparks `Delta`; mark the view tile `news`; mark the label tile `web`; click `Delete`; click `Delete and sparks`; undo | the list is `news`, `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`; `Beta` has the labels `web`; `Gamma` has the labels `news`, `web` |

## What a right-click marks

In Edit, what was not marked becomes the only marked one. Built-in views leave the marks alone.

| Rule | Given                             | Do                                                                          | Then               |
| ---- | --------------------------------- | --------------------------------------------------------------------------- | ------------------ |
| M71  | Edit is on                        | right-click the spark `Alpha`                                               | marked are `Alpha` |
| M72  | Edit is on                        | right-click the spark `Alpha`; press Esc                                    | marked are `Alpha` |
| M73  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the spark `Beta` | marked are `Beta`  |
| M74  | Edit is on                        | mark the sparks `Delta`; mark the view `news`; right-click the view `Mine`  | marked are `Mine`  |
| M75  | the labels are listed; Edit is on | mark the sparks `Delta`; right-click the label `web`                        | marked are `web`   |
| M76  | Edit is on                        | mark the sparks `Delta`; right-click the view `All`                         | marked are `Delta` |
| M77  |                                   | right-click the spark `Alpha`; press Esc                                    | marked are nothing |
| M78  |                                   | right-click the view `news`; press Esc                                      | marked are nothing |
