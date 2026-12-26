# Edit, marks, Undo and where a result is shown

`Docs` and `Wiki` are there twice each: they are what Duplicates lists.

| Spark | Labels    | URL            |
| ----- | --------- | -------------- |
| Alpha | news      |                |
| Beta  | web       |                |
| Gamma | news, web |                |
| Delta |           |                |
| Docs  |           |                |
| Docs  |           | docs?from=mail |
| Wiki  |           |                |
| Wiki  |           | wiki?from=mail |

| View |
| ---- |
| news |
| web  |
| Mine |
| Mine |

## Edit and Done

| Rule | Given      | Do                                                                | Then                                           |
| ---- | ---------- | ----------------------------------------------------------------- | ---------------------------------------------- |
| E1   |            | turn Edit on                                                      | Edit is on; the button reads `Done`            |
| E2   | Edit is on | turn Edit off                                                     | Edit is off; the button reads `Edit`           |
| E3   |            | click the spark `Alpha`                                           | the page `alpha` opens                         |
| E4   |            | Ctrl-click the view `news`                                        | `news` is open; marked are nothing             |
| E5   | Edit is on | click the pencil of `Alpha`                                       | the dialog is `Edit spark`; marked are nothing |
| E6   |            | in the menu of the spark `Alpha` pick `Delete`; open `Duplicates` | Edit is off                                    |
| E48  |            | Ctrl-click the spark `Alpha`                                      | new tabs open on `alpha`; FireDial stays       |

## Marking

| Rule | Given                             | Do                                                                 | Then                                                 |
| ---- | --------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------- |
| E7   | Edit is on                        | click the spark `Alpha`                                            | marked are `Alpha`; beside Undo it says `1 selected` |
| E8   | Edit is on                        | click the spark `Alpha`; click the spark `Alpha`                   | marked are nothing                                   |
| E9   | Edit is on                        | click the spark `Alpha`; Shift-click the spark `Delta`             | marked are `Alpha`, `Beta`, `Delta`                  |
| E10  | Edit is on                        | mark the sparks `Alpha`, `Beta`; Shift-click the spark `Beta`      | marked are `Alpha`                                   |
| E11  | Edit is on                        | press Space on the spark `Alpha`                                   | marked are `Alpha`                                   |
| E12  | Edit is on                        | press Space on the spark `Alpha`; press Space on the spark `Alpha` | marked are nothing                                   |
| E13  | the views are listed; Edit is on  | Ctrl-click the view `news`; Shift-click the view `Mine`            | marked are `news`, `web`, `Mine`                     |
| E14  | the views are listed; Edit is on  | Ctrl-click the view `news`; click the view `news`                  | marked are nothing; `All` is open                    |
| E15  | Edit is on                        | mark the spark `Alpha`; open `news`                                | marked are nothing                                   |
| E49  | the labels are listed; Edit is on | Ctrl-click the label `news`; click the label `news`                | marked are nothing; `All` is open                    |

## The buttons at the bottom

| Rule | Given                                                  | Do                                                   | Then                                                                     |
| ---- | ------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| E16  | Edit is on                                             |                                                      | armed are nothing                                                        |
| E17  | Edit is on                                             | mark the spark `Alpha`                               | armed are `Delete`, `Edit labels`, `Previews`                            |
| E18  | Edit is on                                             | mark the sparks `Alpha`, `Beta`                      | armed are `Delete`, `Edit labels`, `Previews`                            |
| E19  | the views are listed; Edit is on                       | mark the views `news`, `web`                         | armed are `Delete`, `Merge`                                              |
| E20  | the views are listed; Edit is on                       | mark the spark `Alpha`; mark the views `news`, `web` | `Delete` is armed; `Merge` is not armed                                  |
| E50  | the labels are listed; Edit is on                      | mark the spark `Alpha`; mark the label `news`        | `Delete` is armed; `Merge` is not armed                                  |
| E21  | Edit is on                                             | click `Delete`                                       | the notification says `Select sparks or views to delete them`            |
| E22  | Edit is on; the labels are listed                      | click `Delete`                                       | the notification says `Select sparks or labels to delete them`           |
| E23  | the views are listed; Edit is on                       | click `Merge`                                        | the notification says `Select multiple views to merge them`              |
| E24  | Edit is on; the labels are listed                      | click `Merge`                                        | the notification says `Select multiple labels to merge them`             |
| E25  | Edit is on                                             | mark the spark `Alpha`; click `Merge`                | the notification says `Merge sparks in Duplicates`                       |
| E26  | Edit is on; `Duplicates` is open                       | click `Merge`                                        | the notification says `Select multiple sparks in a group to merge them`  |
| E27  | Edit is on                                             | click `Edit labels`                                  | the notification says `Select sparks to edit their labels`               |
| E28  | Edit is on                                             | click `Previews`                                     | the notification says `Select sparks to refresh or clear their previews` |
| E29  | Edit is on; `news` is open                             | click `Remove from news`                             | the notification says `Select sparks to remove them`                     |
| E51  | Edit is on; `Empty` is open                            | click `Delete`                                       | the notification says `Select views or labels to delete them`            |
| E52  | `news` also filters `+web`; Edit is on; `news` is open | mark the spark `Beta`; click `Remove from news`      | the notification says `The filter shows the selected sparks`             |

## Where a result is shown

| Rule | Given                            | Do                                                                           | Then                                                                         |
| ---- | -------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| E30  | Edit is on                       | mark the sparks `Alpha`, `Beta`; click `Delete`                              | beside Undo it says `2 deleted`; no notification                             |
| E31  | the views are listed; Edit is on | mark the views `news`, `web`; click `Merge`                                  | beside Undo it says `2 merged`; no notification                              |
| E32  |                                  | in the menu of the spark `Alpha` pick `Delete`                               | the Undo block shows; beside Undo it says `1 deleted`; no notification       |
| E33  |                                  | in the menu of the spark `Alpha` pick `Delete`; see `1 deleted`; open `news` | the Undo block is hidden                                                     |
| E34  | Edit is on                       | mark the spark `Alpha`; click `Delete`; see `1 deleted`; turn Edit off       | the Undo block is hidden                                                     |
| E35  | Edit is on; `Duplicates` is open | mark both sparks `Docs`; click `Merge`                                       | the notification says `2 merged`                                             |
| E36  | Edit is on; `Duplicates` is open | mark both sparks `Docs`; click `Merge`; click the notification               | `All` is open                                                                |
| E37  | Edit is on; `Duplicates` is open | mark both sparks `Docs`; mark both sparks `Wiki`; click `Merge`              | `Duplicates` is open; beside Undo it says `4 merged into 2`; no notification |

## Undo and Redo

| Rule | Given                            | Do                                                                         | Then                                                                       |
| ---- | -------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| E38  | Edit is on                       | mark the sparks `Alpha`, `Beta`; click `Delete`; undo                      | it shows `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki` |
| E39  | Edit is on                       | mark the sparks `Alpha`, `Beta`; click `Delete`; undo; redo                | it shows `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`                  |
| E40  | the views are listed; Edit is on | mark the views `news`, `web`; click `Merge`; undo                          | the list is `news`, `web`, `Mine`, `Mine`                                  |
| E41  | Edit is on                       | mark the spark `Alpha`; press Esc; undo                                    | marked are `Alpha`                                                         |
| E42  |                                  | in the menu of the spark `Alpha` pick `Delete`; press Ctrl+Z; press Ctrl+Y | it shows `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`          |

## Esc: the list, the search, the marks, Edit

| Rule | Given      | Do                                                                                          | Then                                                                   |
| ---- | ---------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| E43  | Edit is on | search `al`; press Esc                                                                      | the list is closed; the search is `al`; Edit is on                     |
| E44  | Edit is on | search `al`; press Esc; press Esc                                                           | the search is empty; Edit is on                                        |
| E45  | Edit is on | search `al`; leave the search field; press Esc                                              | the search is empty; Edit is on                                        |
| E46  | Edit is on | mark the spark `Alpha`; press Esc                                                           | marked are nothing; Edit is on                                         |
| E47  | Edit is on | mark the spark `Alpha`; press Esc; press Esc                                                | Edit is off                                                            |
| E53  | Edit is on | mark the spark `Alpha`; search `al`; press Esc                                              | the list is closed; marked are `Alpha`; the search is `al`; Edit is on |
| E54  | Edit is on | mark the spark `Alpha`; search `al`; press Esc; press Esc                                   | marked are nothing; the search is `al`; Edit is on                     |
| E55  | Edit is on | mark the spark `Alpha`; search `al`; press Esc; press Esc; press Esc                        | marked are nothing; the search is empty; Edit is on                    |
| E56  | Edit is on | mark the spark `Alpha`; search `al`; press Esc; press Esc; press Esc; press Esc             | Edit is off                                                            |
| E57  | Edit is on | search `al`; press Enter; mark the spark `Alpha`; focus the chip `al`; press Esc            | marked are nothing; the chips are `al`; Edit is on                     |
| E58  | Edit is on | search `al`; press Enter; mark the spark `Alpha`; focus the chip `al`; press Esc; press Esc | the chips are nothing; Edit is on                                      |
