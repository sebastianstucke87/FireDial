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

| Rule | Given                             | Do                                                                | Then                                            |
| ---- | --------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------- |
| E1   |                                   | turn Edit on                                                      | Edit is on; the button reads `Done`             |
| E103 | the labels are listed             | turn Edit on                                                      | Edit is on; the button reads `Done`             |
| E2   | Edit is on                        | turn Edit off                                                     | Edit is off; the button reads `Edit`            |
| E104 | the views are listed; Edit is on  | mark the spark `Alpha`; turn Edit off                             | marked are nothing; Edit is off                 |
| E105 | the views are listed; Edit is on  | mark the view `news`; turn Edit off                               | marked are nothing; Edit is off                 |
| E106 | Edit is on; the labels are listed | mark the label `news`; turn Edit off                              | marked are nothing; Edit is off                 |
| E107 | the views are listed; Edit is on  | mark the spark `Alpha`; mark the view `news`; turn Edit off       | marked are nothing; Edit is off                 |
| E108 | the views are listed; Edit is on  | mark the spark `Alpha`; reload                                    | marked are nothing; Edit is off                 |
| E3   |                                   | click the spark `Alpha`                                           | the page `alpha` opens                          |
| E4   |                                   | Ctrl-click the view `news`                                        | `news` is open; marked are nothing              |
| E5   | Edit is on                        | click the pencil of `Alpha`                                       | the dialog is `Edit spark`; marked are nothing  |
| E6   |                                   | in the menu of the spark `Alpha` pick `Delete`; open `Duplicates` | Edit is off                                     |
| E48  |                                   | Ctrl-click the spark `Alpha`                                      | new tabs open on `alpha`; FireDial stays        |
| E92  | the labels are listed             | Ctrl-click the label `news`                                       | `news` is open; marked are nothing; Edit is off |
| E109 | the views are listed              | Shift-click the view `news`                                       | `news` is open; marked are nothing; Edit is off |
| E140 | the labels are listed             | Shift-click the label `news`                                      | `news` is open; marked are nothing; Edit is off |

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
| E141 | Edit is on; the labels are listed | Ctrl-click the label `Mine`; Shift-click the label `web`           | marked are `Mine`, `news`, `web`                     |
| E14  | the views are listed; Edit is on  | Ctrl-click the view `news`; click the view `news`                  | marked are nothing; `All` is open                    |
| E15  | Edit is on                        | mark the spark `Alpha`; open `news`                                | marked are nothing                                   |
| E110 | the views are listed; Edit is on  | mark the spark `Alpha`; mark the view `news`; open `web`           | marked are nothing; `web` is open                    |
| E49  | the labels are listed; Edit is on | Ctrl-click the label `news`; click the label `news`                | marked are nothing; `All` is open                    |

## The buttons at the bottom

| Rule | Given                                                  | Do                                                                                            | Then                                                                                                                |
| ---- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| E16  | Edit is on                                             |                                                                                               | armed are nothing                                                                                                   |
| E17  | Edit is on                                             | mark the spark `Alpha`                                                                        | armed are `Delete`, `Edit labels`, `Previews`                                                                       |
| E18  | Edit is on                                             | mark the sparks `Alpha`, `Beta`                                                               | armed are `Delete`, `Edit labels`, `Previews`                                                                       |
| E19  | the views are listed; Edit is on                       | mark the views `news`, `web`                                                                  | armed are `Delete`, `Merge`                                                                                         |
| E20  | the views are listed; Edit is on                       | mark the spark `Alpha`; mark the views `news`, `web`                                          | armed are `Delete`                                                                                                  |
| E50  | the labels are listed; Edit is on                      | mark the spark `Alpha`; mark the label `news`                                                 | armed are `Delete`                                                                                                  |
| E21  | Edit is on                                             | click `Delete`                                                                                | the notification says `Select sparks or views to delete them`                                                       |
| E22  | Edit is on; the labels are listed                      | click `Delete`                                                                                | the notification says `Select sparks or labels to delete them`                                                      |
| E23  | the views are listed; Edit is on                       | click `Merge`                                                                                 | the notification says `Select multiple views to merge them`                                                         |
| E24  | Edit is on; the labels are listed                      | click `Merge`                                                                                 | the notification says `Select multiple labels to merge them`                                                        |
| E25  | Edit is on                                             | mark the spark `Alpha`; click `Merge`                                                         | the notification says `Merge sparks in Duplicates`                                                                  |
| E26  | Edit is on; `Duplicates` is open                       | click `Merge`                                                                                 | the notification says `Select multiple sparks in a group to merge them`                                             |
| E27  | Edit is on                                             | click `Edit labels`                                                                           | the notification says `Select sparks to edit their labels`                                                          |
| E28  | Edit is on                                             | click `Previews`                                                                              | the notification says `Select sparks to refresh or clear their previews`                                            |
| E29  | Edit is on; `news` is open                             | click `Remove from news`                                                                      | the notification says `Select sparks to remove them`                                                                |
| E51  | Edit is on; `Empty` is open                            | click `Delete`                                                                                | the notification says `Select views or labels to delete them`                                                       |
| E52  | `news` also filters `+web`; Edit is on; `news` is open | mark the spark `Beta`; click `Remove from news`                                               | the notification says `The filter shows the selected sparks`                                                        |
| E59  | the views are listed; Edit is on; `news` is open       |                                                                                               | armed are `Delete`                                                                                                  |
| E60  | Edit is on; the labels are listed; `news` is open      |                                                                                               | armed are `Delete`                                                                                                  |
| E61  | the views are listed; Edit is on; `news` is open       | point at `Delete`                                                                             | dimmed are `news`                                                                                                   |
| E62  | Edit is on; the labels are listed; `news` is open      | point at `Delete`                                                                             | dimmed are `news`                                                                                                   |
| E63  | the views are listed; Edit is on; `news` is open       | click `Delete`                                                                                | it asks `Delete news only, or with its 2 sparks?`                                                                   |
| E142 | the views are listed; Edit is on                       | drag the view `news` onto Delete                                                              | it asks `Delete news only, or with its 2 sparks?`                                                                   |
| E143 | the views are listed; Edit is on                       | drag the spark `Delta` onto Delete                                                            | no dialog; beside Undo it says `1 deleted`; it shows `Alpha`, `Beta`, `Gamma`, `Docs`, `Docs`, `Wiki`, `Wiki`       |
| E64  | the views are listed; Edit is on; `news` is open       | click `Delete`; click `Cancel`                                                                | no dialog; the list is `news`, `web`, `Mine`, `Mine`; `news` is open                                                |
| E65  | the views are listed; Edit is on; `news` is open       | click `Delete`; click `Delete view`                                                           | the list is `web`, `Mine`, `Mine`; `All` is open                                                                    |
| E66  | the views are listed; Edit is on; `news` is open       | in the menu of the view `news` pick `Delete`; click `Delete view`                             | the list is `web`, `Mine`, `Mine`; `All` is open                                                                    |
| E67  | the views are listed; Edit is on; `news` is open       | click `Delete`; click `Delete view`; undo                                                     | the list is `news`, `web`, `Mine`, `Mine`                                                                           |
| E68  | Edit is on; the labels are listed; `news` is open      | click `Delete`                                                                                | the list is `Mine`, `web`; `All` is open; beside Undo it says `1 deleted`; no dialog; no notification               |
| E69  | Edit is on; the labels are listed; `news` is open      | click `Delete`; undo                                                                          | the list is `Mine`, `news`, `web`                                                                                   |
| E70  | the views are listed; Edit is on; `news` is open       | mark the spark `Alpha`; click `Delete`                                                        | no dialog; the list is `news`, `web`, `Mine`, `Mine`; `news` is open; it shows `Gamma`                              |
| E71  | Edit is on; `Duplicates` is open                       |                                                                                               | armed are nothing                                                                                                   |
| E72  | Edit is on; `Unlabeled` is open                        | click `Delete`                                                                                | the notification says `Select sparks or views to delete them`                                                       |
| E73  | the views are listed; Edit is on; `news` is open       | search `al`                                                                                   | armed are nothing                                                                                                   |
| E74  | the views are listed; Edit is on; `news` is open       | press Del                                                                                     | it asks `Delete news only, or with its 2 sparks?`                                                                   |
| E75  | the views are listed; Edit is on; `news` is open       | press Del; click `Delete view`                                                                | the list is `web`, `Mine`, `Mine`                                                                                   |
| E76  | Edit is on; the labels are listed; `news` is open      | press Del                                                                                     | the list is `Mine`, `web`                                                                                           |
| E77  | Edit is on; the labels are listed; `news` is open      | Del repeats                                                                                   | the list is `Mine`, `news`, `web`                                                                                   |
| E78  | the views are listed; `news` is open                   | press Del                                                                                     | no dialog; the list is `news`, `web`, `Mine`, `Mine`                                                                |
| E79  | Edit is on; the labels are listed; `news` is open      | in the menu of the label `news` pick `Delete`                                                 | the list is `Mine`, `web`; `All` is open                                                                            |
| E80  | the views are listed; Edit is on; `news` is open       | mark the spark `Alpha`; mark the view `web`                                                   | armed are `Delete`                                                                                                  |
| E81  | the views are listed; Edit is on                       | mark the spark `Alpha`; mark the view `news`; click `Edit labels`                             | the notification says `Select sparks to edit their labels`; no dialog                                               |
| E82  | the views are listed; Edit is on                       | mark the spark `Alpha`; mark the view `news`; click `Previews`                                | the notification says `Select sparks to refresh or clear their previews`                                            |
| E83  | the views are listed; Edit is on; `news` is open       | mark the spark `Alpha`; mark the view `web`; click `Remove from news`                         | the notification says `Select sparks to remove them`                                                                |
| E84  | the views are listed; Edit is on                       |                                                                                               | `Delete` has no "!"                                                                                                 |
| E85  | the views are listed; Edit is on                       | mark the views `news`, `web`                                                                  | `Delete` has no "!"                                                                                                 |
| E86  | Edit is on; `Unlabeled` is open                        | press Del                                                                                     | the notification says `Select sparks or views to delete them`                                                       |
| E87  | Edit is on; `Empty` is open                            | press Del                                                                                     | the notification says `Select views or labels to delete them`                                                       |
| E88  | Edit is on; the labels are listed                      | press Del                                                                                     | the notification says `Select sparks or labels to delete them`                                                      |
| E93  | the views are listed; Edit is on                       | note the buttons at the bottom; mark the spark `Alpha`; press Esc                             | the buttons at the bottom are as noted                                                                              |
| E94  | the views are listed; Edit is on                       | note the buttons at the bottom; mark the spark `Alpha`                                        | the buttons at the bottom are as noted                                                                              |
| E95  | the views are listed; Edit is on                       | note the buttons at the bottom; mark the sparks `Alpha`, `Beta`                               | the buttons at the bottom are as noted                                                                              |
| E96  | the views are listed; Edit is on                       | note the buttons at the bottom; mark the view `news`                                          | the buttons at the bottom are as noted                                                                              |
| E97  | Edit is on; the labels are listed                      | note the buttons at the bottom; mark the label `news`                                         | the buttons at the bottom are as noted                                                                              |
| E98  | the views are listed; Edit is on                       | note the buttons at the bottom; mark the sparks `Alpha`, `Beta`; mark the views `news`, `web` | the buttons at the bottom are as noted                                                                              |
| E111 | the labels are listed; `news` is open                  | press Del                                                                                     | no dialog; the list is `Mine`, `news`, `web`                                                                        |
| E112 | the views are listed; Edit is on                       | press Del                                                                                     | the notification says `Select sparks or views to delete them`                                                       |
| E113 | the views are listed; Edit is on; `Duplicates` is open | press Del                                                                                     | the notification says `Select sparks or views to delete them`                                                       |
| E152 | Edit is on; the labels are listed; `news` is open      | mark the spark `Alpha`; click `Delete`; click `Delete`                                        | no dialog; the list is `Mine`, `news`, `web`; the notification says `Select sparks or labels to delete them`        |
| E153 | Edit is on; the labels are listed; `news` is open      | mark the spark `Alpha`; press Del; press Del                                                  | no dialog; the list is `Mine`, `news`, `web`; the notification says `Select sparks or labels to delete them`        |
| E154 | the views are listed; Edit is on; `news` is open       | mark the spark `Alpha`; click `Delete`; click `Delete`                                        | no dialog; the list is `news`, `web`, `Mine`, `Mine`; the notification says `Select sparks or views to delete them` |
| E155 | Edit is on; the labels are listed; `news` is open      | mark the spark `Alpha`; click `Delete`; list the views; list the labels; click `Delete`       | the list is `Mine`, `web`; `All` is open                                                                            |
| E156 | Edit is on; `news` is open                             | search `al`                                                                                   | the sparks can't be sorted                                                                                          |
| E114 | the views are listed; Edit is on; `Offline` is open    | press Del                                                                                     | the notification says `Select sparks or views to delete them`                                                       |
| E115 | the views are listed; Edit is on                       | mark the sparks `Alpha`, `Beta`; press Del                                                    | no dialog; beside Undo it says `2 deleted`; it shows `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`               |
| E116 | Edit is on; the labels are listed                      | mark the sparks `Alpha`, `Beta`; press Del                                                    | no dialog; beside Undo it says `2 deleted`; it shows `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`               |
| E117 | the views are listed; Edit is on                       | mark the views `news`, `web`; press Del; click `Delete views`                                 | the list is `Mine`, `Mine`; it shows `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`              |
| E118 | Edit is on; the labels are listed                      | mark the labels `news`, `web`; press Del                                                      | no dialog; the list is `Mine`; `Gamma` has the labels nothing                                                       |
| E119 | the views are listed; Edit is on                       | mark the spark `Delta`; mark the view `news`; press Del                                       | it asks `Delete 1 view and 1 spark only, or with its 2 sparks?`                                                     |
| E120 | Edit is on; the labels are listed                      | mark the spark `Delta`; mark the label `web`; press Del                                       | no dialog; the list is `Mine`, `news`; it shows `Alpha`, `Beta`, `Gamma`, `Docs`, `Docs`, `Wiki`, `Wiki`            |
| E121 | the views are listed; Edit is on; `Duplicates` is open | click `Delete`                                                                                | the notification says `Select sparks or views to delete them`                                                       |
| E122 | the views are listed; Edit is on; `Offline` is open    | click `Delete`                                                                                | the notification says `Select sparks or views to delete them`                                                       |
| E123 | the views are listed; Edit is on                       | mark the views `news`, `web`; click `Delete`; click `Delete views`                            | the list is `Mine`, `Mine`; it shows `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`              |
| E124 | Edit is on; the labels are listed                      | mark the labels `news`, `web`; click `Delete`                                                 | no dialog; the list is `Mine`; `Gamma` has the labels nothing                                                       |
| E125 | Edit is on; the labels are listed                      | mark the spark `Delta`; mark the label `web`; click `Delete`                                  | no dialog; the list is `Mine`, `news`; it shows `Alpha`, `Beta`, `Gamma`, `Docs`, `Docs`, `Wiki`, `Wiki`            |
| E126 | Edit is on; the labels are listed                      | mark the spark `Alpha`; click `Merge`                                                         | the notification says `Merge sparks in Duplicates`                                                                  |
| E127 | the views are listed; Edit is on                       | mark the spark `Alpha`; mark the views `news`, `web`; click `Merge`                           | the notification says `Select multiple views to merge them`; the list is `news`, `web`, `Mine`, `Mine`              |
| E128 | Edit is on; the labels are listed                      | mark the spark `Alpha`; mark the labels `news`, `web`; click `Merge`                          | the notification says `Select multiple labels to merge them`; the list is `Mine`, `news`, `web`                     |
| E129 | the views are listed; Edit is on                       | mark the view `news`; click `Edit labels`                                                     | the notification says `Select sparks to edit their labels`; no dialog                                               |
| E130 | Edit is on; the labels are listed                      | mark the label `news`; click `Edit labels`                                                    | the notification says `Select sparks to edit their labels`; no dialog                                               |
| E131 | the views are listed; Edit is on                       | mark the spark `Alpha`; click `Previews`                                                      | no notification; marked are `Alpha`                                                                                 |
| E132 | the views are listed; Edit is on                       | mark the view `news`; click `Previews`                                                        | the notification says `Select sparks to refresh or clear their previews`                                            |
| E133 | Edit is on; the labels are listed                      | mark the label `news`; click `Previews`                                                       | the notification says `Select sparks to refresh or clear their previews`                                            |
| E134 | the views are listed; Edit is on; `news` is open       | mark the view `web`; click `Remove from news`                                                 | the notification says `Select sparks to remove them`                                                                |
| E135 | Edit is on; the labels are listed; `news` is open      | mark the label `web`; click `Remove from news`                                                | the notification says `Select sparks to remove them`                                                                |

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

| Rule | Given                                             | Do                                                                                           | Then                                                                                 |
| ---- | ------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| E43  | Edit is on                                        | search `al`; press Esc                                                                       | the list is closed; the search is `al`; Edit is on                                   |
| E44  | Edit is on                                        | search `al`; press Esc; press Esc                                                            | the search is empty; Edit is on                                                      |
| E45  | Edit is on                                        | search `al`; leave the search field; press Esc                                               | the search is empty; Edit is on                                                      |
| E46  | Edit is on                                        | mark the spark `Alpha`; press Esc                                                            | marked are nothing; Edit is on                                                       |
| E47  | Edit is on                                        | mark the spark `Alpha`; press Esc; press Esc                                                 | Edit is off                                                                          |
| E136 | the views are listed; Edit is on                  | mark the view `news`; press Esc                                                              | marked are nothing; Edit is on                                                       |
| E137 | Edit is on; the labels are listed                 | mark the label `news`; press Esc                                                             | marked are nothing; Edit is on                                                       |
| E138 | the views are listed; Edit is on                  | mark the spark `Alpha`; mark the view `news`; press Esc                                      | marked are nothing; Edit is on                                                       |
| E144 | the views are listed; `news` is open              | list the labels                                                                              | the list is `Mine`, `news`, `web`; `news` is open; it shows `Alpha`, `Gamma`         |
| E145 | the labels are listed; `news` is open             | list the views                                                                               | the list is `news`, `web`, `Mine`, `Mine`; `news` is open; it shows `Alpha`, `Gamma` |
| E146 | the views are listed; Edit is on; `news` is open  | list the labels                                                                              | `news` is open; it shows `Alpha`, `Gamma`; Edit is on                                |
| E147 | the views are listed; Edit is on                  | mark the spark `Alpha`; list the labels                                                      | marked are `Alpha`                                                                   |
| E148 | the views are listed; Edit is on; `news` is open  | mark the spark `Alpha`; list the labels                                                      | marked are `Alpha`; `news` is open                                                   |
| E149 | the labels are listed; Edit is on; `news` is open | mark the spark `Alpha`; list the views                                                       | marked are `Alpha`; `news` is open                                                   |
| E150 | the views are listed; Edit is on                  | mark the view `news`; list the labels                                                        | marked are nothing                                                                   |
| E151 | the labels are listed; Edit is on                 | mark the label `news`; list the views                                                        | marked are nothing                                                                   |
| E139 |                                                   | search `al`; leave the search field; press Esc                                               | the search is empty; Edit is off                                                     |
| E53  | Edit is on                                        | mark the spark `Alpha`; search `al`; press Esc                                               | the list is closed; marked are `Alpha`; the search is `al`; Edit is on               |
| E54  | Edit is on                                        | mark the spark `Alpha`; search `al`; press Esc; press Esc                                    | marked are nothing; the search is `al`; Edit is on                                   |
| E55  | Edit is on                                        | mark the spark `Alpha`; search `al`; press Esc; press Esc; press Esc                         | marked are nothing; the search is empty; Edit is on                                  |
| E56  | Edit is on                                        | mark the spark `Alpha`; search `al`; press Esc; press Esc; press Esc; press Esc              | Edit is off                                                                          |
| E57  | Edit is on                                        | search `al`; press Enter; mark the spark `Alpha`; focus the chip `al`; press Esc             | marked are nothing; the chips are `al`; Edit is on                                   |
| E58  | Edit is on                                        | search `al`; press Enter; mark the spark `Alpha`; focus the chip `al`; press Esc; press Esc  | the chips are nothing; Edit is on                                                    |
| E89  | Edit is on                                        | mark the spark `Alpha`; search `al`; leave the search field; press Esc                       | marked are nothing; the search is `al`; Edit is on                                   |
| E90  | Edit is on                                        | mark the spark `Alpha`; search `al`; leave the search field; press Esc; press Esc            | the search is empty; Edit is on                                                      |
| E91  | Edit is on                                        | mark the spark `Alpha`; search `al`; leave the search field; press Esc; press Esc; press Esc | Edit is off                                                                          |

## Names

| Rule | Given      | Do                                                                                                        | Then                                                                                                                                                 |
| ---- | ---------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| E99  | Edit is on | in the menu of the spark `Alpha` pick `Edit spark`; name the spark `+a, <b> "c"`; click `Save`            | a spark is called `+a, <b> "c"`                                                                                                                      |
| E102 | Edit is on | in the menu of the spark `Alpha` pick `Edit spark`; give the spark a name of 401 characters; click `Save` | it says `Names can't be over 400 characters`; the dialog is `Edit spark`; it shows `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki` |

## Deleting in the dialog

| Rule | Given                      | Do                                                                                               | Then                                                                                                          |
| ---- | -------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| E157 | Edit is on                 | in the menu of the spark `Alpha` pick `Edit spark`; click `Delete`                               | no dialog; beside Undo it says `1 deleted`; it shows `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki` |
| E158 | Edit is on; `news` is open | in the menu of the spark `Alpha` pick `Edit spark`; click `Delete`; undo                         | it shows `Alpha`, `Gamma`; `Alpha` has the labels `news`                                                      |
| E159 | Edit is on                 | in the menu of the spark `Alpha` pick `Edit spark`; name the spark `Other`; click `Delete`; undo | it shows `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`, `Wiki`, `Wiki`                                    |

## A URL over the limit

| Rule | Given      | Do                                                                       | Then                                                                                  |
| ---- | ---------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| E100 | Edit is on | add a spark with a URL of 4001 characters                                | it says `URLs can't be over 4000 characters`; no URL is stored over or near the limit |
| E101 | Edit is on | click the pencil of `Alpha`; type a URL of 4001 characters; click `Save` | it says `URLs can't be over 4000 characters`; no URL is stored over or near the limit |
