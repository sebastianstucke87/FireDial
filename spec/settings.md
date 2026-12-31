# Settings

The panel beside the sparks while Edit is on. A setting changes what it names at once, shows what is
picked and is still so after a reload. A button with the warning sign asks with a box to tick, and the
button of the question has the same name.

| Spark | Labels | URL            |
| ----- | ------ | -------------- |
| Alpha | news   |                |
| Beta  |        |                |
| Gamma | web    | gamma          |
| Gamma | wiki   | gamma          |
| Delta | help   | delta          |
| Delta | web    | delta          |
| Docs  |        | docs           |
| Docs  |        | docs?from=mail |

| View |
| ---- |
| news |
| Mine |

| Label |
| ----- |
| Idle  |

## The panel

| Rule | Given      | Do  | Then                                                                                                 |
| ---- | ---------- | --- | ---------------------------------------------------------------------------------------------------- |
| T71  | Edit is on |     | the sections are `Look`, `Views`, `Sparks`, `Sync`, `Permissions`, `Backup`, `Import`, `Start fresh` |
| T72  | Edit is on |     | the colors are `FireDial`, `Forest`, `Ocean`, `Violet`, `Rose`, `Teal`, `Berry`, `Custom`            |

## Look

| Rule | Given      | Do                                                                             | Then                                                                           |
| ---- | ---------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| T1   | Edit is on | pick `Dark` for `Theme`                                                        | the page is dark; `Theme` shows `Dark`                                         |
| T2   | Edit is on | pick `Dark` for `Theme`; reload; turn Edit on                                  | the page is dark; `Theme` shows `Dark`                                         |
| T3   | Edit is on | pick `Dark` for `Theme`; pick `Light` for `Theme`                              | the page is light; `Theme` shows `Light`                                       |
| T4   | Edit is on | pick `Ocean` for `Color`; reload; turn Edit on                                 | the accent is the color of `Ocean`; `Color` shows `Ocean`                      |
| T5   | Edit is on | pick `Custom` for `Color`; enter the color `#00695c`                           | the accent is `#00695c`; `Color` shows `Custom`                                |
| T6   | Edit is on | pick `Custom` for `Color`; enter the color `#00695c`; reload; turn Edit on     | the accent is `#00695c`; `Color` shows `Custom`                                |
| T7   | Edit is on | pick `Ocean` for `Color`; undo                                                 | the accent is the color of `FireDial`; `Color` shows `FireDial`                |
| T8   | Edit is on | drag the sidebar's edge right; reload                                          | the sidebar is wider                                                           |
| T9   | Edit is on | drag the sidebar's edge far left; reload                                       | the sidebar is 220 wide                                                        |
| T41  | Edit is on | pick `Hide` for `Counts`; reload; turn Edit on                                 | no view shows its count; `Counts` shows `Hide`                                 |
| T42  | Edit is on | pick `Hide` for `Counts`; pick `Show` for `Counts`                             | every view shows its count; `Counts` shows `Show`                              |
| T43  | Edit is on | pick `Hide` for `Labels`; reload; turn Edit on                                 | no spark shows its labels; `Labels` shows `Hide`                               |
| T44  | Edit is on | pick `Mono` for `Labels`; reload; turn Edit on                                 | the labels on the sparks have one color, not the accent; `Labels` shows `Mono` |
| T45  | Edit is on | pick `Solid` for `Labels`; reload; turn Edit on                                | the labels on the sparks have the accent color; `Labels` shows `Solid`         |
| T46  | Edit is on | pick `Hide` for `Labels`; pick `Colorful` for `Labels`                         | the labels on the sparks differ in color; `Labels` shows `Colorful`            |
| T68  | Edit is on | pick `Icons` for `Built-in views`; reload; turn Edit on                        | the built-in views show only their icons; `Built-in views` shows `Icons`       |
| T69  | Edit is on | pick `Icons` for `Built-in views`; pick `Names` for `Built-in views`           | the built-in views show their names; `Built-in views` shows `Names`            |
| T70  | Edit is on | pick `Icons` for `Built-in views`; undo                                        | the built-in views show their names; `Built-in views` shows `Names`            |
| T73  | Edit is on | pick `Subtle` for `Accent`; reload; turn Edit on                               | `Done` is grey with its text in the accent; `Accent` shows `Subtle`            |
| T74  | Edit is on | pick `Subtle` for `Accent`; pick `Bold` for `Accent`                           | the accent is the color of `FireDial`; `Accent` shows `Bold`                   |
| T75  | Edit is on | pick `Subtle` for `Accent`; undo                                               | the accent is the color of `FireDial`; `Accent` shows `Bold`                   |
| T76  | Edit is on | pick `Light` for `Theme`; pick `Subtle` for `Accent`; pick `Ocean` for `Color` | the text of `Done` is the color of `Ocean`                                     |
| T77  | Edit is on | pick `Dark` for `Theme`; pick `Subtle` for `Accent`; pick `Violet` for `Color` | `Done` is grey with its text in the accent; the text of `Done` can be read     |
| T78  | Edit is on | pick `Subtle` for `Accent`; pick `Solid` for `Labels`                          | the labels on the sparks are grey with their text in the accent                |

## Sparks

| Rule | Given      | Do                                                           | Then                                                                      |
| ---- | ---------- | ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| T10  | Edit is on | set `Columns` to `3`; reload; turn Edit on                   | there are `3` columns; `Columns` stands at `3`                            |
| T11  | Edit is on | set `Spacing` to `5`; reload; turn Edit on                   | the sparks are further apart; `Spacing` stands at `5`                     |
| T12  | Edit is on | set `Spacing` to `1`                                         | the sparks are closer together; `Spacing` stands at `1`                   |
| T13  | Edit is on | pick the shape `Line`; reload; turn Edit on                  | every spark has its own line; the shape shows `Line`; off are `Columns`   |
| T14  | Edit is on | pick `Hide` for `Names`; reload; turn Edit on                | no spark shows its name; `Names` shows `Hide`; the list is `news`, `Mine` |
| T15  | Edit is on | pick `Icon` for `Previews`; reload; turn Edit on             | no spark shows its preview; `Previews` shows `Icon`                       |
| T16  | Edit is on | pick `Icon` for `Previews`; pick `Screenshot` for `Previews` | every spark shows its preview; `Previews` shows `Screenshot`              |
| T17  | Edit is on | open `Duplicates`                                            | off are `Shape`, `Columns`, `Names`, `Previews`                           |
| T18  | Edit is on | open `Duplicates`; open `All`                                | off are nothing                                                           |
| T48  | Edit is on |                                                              | the shapes are `Bar`, `Line`, `Panel`, `Rectangle`, `Square`              |

## Built-in views

| Rule | Given                                    | Do                                                                         | Then                                                                                                |
| ---- | ---------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| T19  | Edit is on                               | pick `Hide` for `Empty`; pick `Hide` for `Unlabeled`; reload; turn Edit on | the built-in views are `All`, `Duplicates`, `Offline`; `Empty` shows `Hide`                         |
| T20  | Edit is on                               | pick `Hide` for `Offline`; pick `Show` for `Offline`; reload; turn Edit on | the built-in views are `All`, `Duplicates`, `Empty`, `Offline`, `Unlabeled`; `Offline` shows `Show` |
| T47  | there is no view of your own; Edit is on | pick `Hide` for `All`; reload; turn Edit on                                | the built-in views are `All`, `Duplicates`, `Empty`, `Offline`, `Unlabeled`; `All` shows `Hide`     |

## Merge duplicates

| Rule | Given      | Do                                                                           | Then                                                                                                                                                                                               |
| ---- | ---------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T21  | Edit is on | pick `Merge` for the duplicate sparks                                        | the dialog is `Merge duplicates`; the question says `Merge 4 sparks that share a URL into 2, and new ones as they come.`; `Merge` waits for the box                                                |
| T22  | Edit is on | pick `Merge` for the duplicate sparks; click `Cancel`                        | the sparks are `Alpha`, `Beta`, `Gamma`, `Gamma`, `Delta`, `Delta`, `Docs`, `Docs`; the duplicate sparks show `Allow`                                                                              |
| T23  | Edit is on | pick `Merge` for the duplicate sparks; confirm `Merge`                       | the sparks are `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`; `Gamma` has the labels `web`, `wiki`; `Delta` has the labels `help`, `web`; the duplicate sparks show `Merge`; a backup is saved |
| T24  | Edit is on | pick `Merge` for the duplicate sparks; confirm `Merge`                       | beside Undo it says `4 merged into 2`                                                                                                                                                              |
| T25  | Edit is on | pick `Merge` for the duplicate sparks; confirm `Merge`; reload; turn Edit on | the duplicate sparks show `Merge`                                                                                                                                                                  |
| T26  | Edit is on | pick `Merge` for the duplicate sparks; confirm `Merge`; undo                 | the sparks are `Alpha`, `Beta`, `Gamma`, `Gamma`, `Delta`, `Delta`, `Docs`, `Docs`; the duplicate sparks show `Allow`                                                                              |

## Site access and starting fresh

| Rule | Given                           | Do                                                                                    | Then                                                                                                                                                                                                                                    |
| ---- | ------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T27  | without site access; Edit is on | click the site access button                                                          | the site access button says `Site access allowed` and is off                                                                                                                                                                            |
| T28  | Edit is on                      | pick `Dark` for `Theme`; press `Reset settings`; confirm `Reset settings`             | `Theme` shows `System`; the list is `news`, `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`, `Gamma`, `Delta`, `Delta`, `Docs`, `Docs`; the labels include `Idle`; a backup is saved; the notification says `Backup saved to Downloads` |
| T29  | with site access; Edit is on    | press `Reset settings`; confirm `Reset settings`                                      | the site access button says `Site access allowed` and is off                                                                                                                                                                            |
| T30  | Edit is on                      | press `Delete all`                                                                    | `Delete all` waits for the box                                                                                                                                                                                                          |
| T31  | with site access; Edit is on    | pick `Dark` for `Theme`; press `Delete all`; confirm `Delete all`; turn Edit on       | the sparks are nothing; the list is nothing; the labels do not include `Idle`; `Theme` shows `Dark`; the site access button says `Site access allowed` and is off                                                                       |
| T32  | with site access; Edit is on    | pick `Dark` for `Theme`; press `Start over`; confirm `Start over`; turn Edit on       | the sparks are nothing; the list is nothing; `Theme` shows `System`; the site access button says `Site access allowed` and is off                                                                                                       |
| T33  | with site access; Edit is on    | pick `Dark` for `Theme`; press `Load examples`; confirm `Load examples`; turn Edit on | `Theme` shows `Dark`; the labels do not include `Idle`                                                                                                                                                                                  |

## Save without a change

`Save` is on though nothing changed. It closes the dialog and that's all.

| Rule | Given      | Do                                                                | Then                                                                  |
| ---- | ---------- | ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| T34  | Edit is on | in the menu of the spark `Alpha` pick `Edit spark`; click `Save`  | no dialog; there is no step to undo; beside Undo it says `1 selected` |
| T35  | Edit is on | in the menu of the spark `Alpha` pick `Edit labels`; click `Save` | no dialog; there is no step to undo; beside Undo it says `1 selected` |
| T36  | Edit is on | in the menu of the view `news` pick `Edit view`; click `Save`     | no dialog; there is no step to undo; beside Undo it says nothing      |

## Export and Restore

The file `full` has the spark `New`, the view `Work` and the theme `Dark`; `settings only` has the
theme `Dark` and no sparks.

| Rule | Given      | Do                               | Then                                                                                                |
| ---- | ---------- | -------------------------------- | --------------------------------------------------------------------------------------------------- |
| T37  | Edit is on | press `Restore`                  | the dialog is `Restore`; `Restore` waits for the box                                                |
| T38  | Edit is on | restore the file `full`          | the sparks are `New`; the list is `Work`; the labels do not include `Idle`; `Theme` shows `Dark`    |
| T39  | Edit is on | restore the file `settings only` | the sparks are nothing; the list is nothing; the labels do not include `Idle`; `Theme` shows `Dark` |
| T40  | Edit is on | press `Export`                   | a backup is saved; the notification says `Backup exported`                                          |

## Loading examples and what a question says

| Rule | Given                        | Do                                             | Then                                                                                                                       |
| ---- | ---------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| T49  | there is nothing; Edit is on | pick `Dark` for `Theme`; press `Load examples` | no dialog; there are sparks; `Theme` shows `Dark`                                                                          |
| T52  | Edit is on                   | press `Delete all`                             | the question says `This will delete all sparks, views and labels, and FireDial's bookmark folder.`                         |
| T53  | Edit is on                   | press `Start over`                             | the question says `This will delete all sparks, views and labels, and FireDial's bookmark folder, and reset the settings.` |
| T54  | Edit is on                   | press `Restore`                                | the question says `This will replace all sparks, views and labels, and FireDial's bookmark folder.`                        |
| T55  | Edit is on                   | press `Load examples`                          | the question says `This will replace all sparks, views and labels, and FireDial's bookmark folder.`                        |

## Hidden views, undo, names and labels

| Rule | Given      | Do                                                                            | Then                                                                                     |
| ---- | ---------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| T56  | Edit is on | pick `Hide` for `Duplicates`; reload; turn Edit on                            | the built-in views are `All`, `Empty`, `Offline`, `Unlabeled`; `Duplicates` shows `Hide` |
| T57  | Edit is on | pick `Dark` for `Theme`; undo                                                 | `Theme` shows `System`                                                                   |
| T58  | Edit is on | pick the shape `Line`; undo                                                   | the shape shows `Panel`                                                                  |
| T59  | Edit is on | pick `Hide` for `Names`; undo                                                 | every spark shows its name; `Names` shows `Show`                                         |
| T60  | Edit is on | pick `Hide` for `Labels`; undo                                                | the labels on the sparks have one color, not the accent; `Labels` shows `Mono`           |
| T61  | Edit is on | pick `Hide` for `Counts`; undo                                                | every view shows its count; `Counts` shows `Show`                                        |
| T62  | Edit is on | pick the shape `Bar`; pick `Hide` for `Names`                                 | `Hide` of `Labels` is off                                                                |
| T63  | Edit is on | pick the shape `Bar`; pick `Hide` for `Labels`                                | `Hide` of `Names` is off                                                                 |
| T64  | Edit is on | pick the shape `Line`; pick `Hide` for `Names`                                | `Hide` of `Labels` is off                                                                |
| T65  | Edit is on | pick the shape `Line`; pick `Hide` for `Labels`                               | `Hide` of `Names` is off                                                                 |
| T66  | Edit is on | pick `Dark` for `Theme`; pick `Hide` for `Counts`; pick `Icon` for `Previews` | no notification                                                                          |
| T67  | Edit is on | mark the spark `Alpha`                                                        | the picked part of every switch looks like the spark `Alpha`                             |
