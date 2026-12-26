# Built-in views

All, Duplicates, Empty, Offline and Unlabeled. Two sparks are duplicates when they have the same name,
or are the same page and one URL has all the parameters of the other.

| Spark | Labels | URL            |
| ----- | ------ | -------------- |
| Alpha | news   |                |
| Beta  |        |                |
| Gamma | web    | gone           |
| Delta |        |                |
| Docs  | wiki   | docs           |
| Docs  | help   | docs?from=mail |

| View |
| ---- |
| news |
| Mine |
| Mine |

| Label |
| ----- |
| Idle  |

The page of `gone` is gone, all others are there.

## The list

| Rule | Given      | Do                                                                | Then                                                                        |
| ---- | ---------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| B1   |            |                                                                   | the built-in views are `All`, `Duplicates`, `Empty`, `Offline`, `Unlabeled` |
| B2   |            | list the labels                                                   | the built-in views are `All`, `Duplicates`, `Empty`, `Offline`, `Unlabeled` |
| B3   |            | hide `Duplicates` in the settings; hide `Offline` in the settings | the built-in views are `All`, `Empty`, `Unlabeled`                          |
| B4   |            | hide `All` in the settings                                        | the built-in views are `Duplicates`, `Empty`, `Offline`, `Unlabeled`        |
| B5   | Edit is on | open `Offline`                                                    | its name can't be edited                                                    |
| B6   | Edit is on | drag the view `Offline` onto `Duplicates`                         | the built-in views are `All`, `Duplicates`, `Empty`, `Offline`, `Unlabeled` |
| B7   | Edit is on | mark the views `Duplicates`, `Unlabeled`                          | marked are nothing                                                          |
| B8   | Edit is on | drag the spark `Delta` onto `Unlabeled`                           | `Delta` has the labels nothing                                              |
| B9   | Edit is on | drag the spark `Delta` onto `Duplicates`                          | `Delta` has the labels nothing                                              |

## What each lists, and its buttons

| Rule | Given      | Do                | Then                                                                                                    |
| ---- | ---------- | ----------------- | ------------------------------------------------------------------------------------------------------- |
| B10  |            | open `All`        | it shows `Alpha`, `Beta`, `Gamma`, `Delta`, `Docs`, `Docs`; nothing is beside the search                |
| B11  |            | open `Duplicates` | it shows `Docs`, `Docs`; `Duplicates` counts `1`; beside the search is `Merge all`                      |
| B12  |            | open `Empty`      | the tiles are `Mine`, `Mine`, `Idle`, `Mine`; `Empty` counts `4`; beside the search is `Delete empty`   |
| B13  |            | open `Offline`    | it shows nothing; `Offline` has no count; the page says `Not checked yet`; beside the search is `Check` |
| B14  |            | open `Unlabeled`  | it shows `Beta`, `Delta`; `Unlabeled` counts `2`; beside the search is `Label all`                      |
| B15  | Edit is on | open `All`        | the bottom bar has `Delete`, `Merge`, `Edit labels`, `Previews`                                         |
| B16  | Edit is on | open `Duplicates` | the bottom bar has `Delete`, `Merge`                                                                    |
| B17  | Edit is on | open `Empty`      | the bottom bar has `Delete`                                                                             |
| B18  | Edit is on | open `Offline`    | the bottom bar has `Delete`; beside the search is `Check`                                               |
| B19  | Edit is on | open `Unlabeled`  | the bottom bar has `Delete`, `Edit labels`                                                              |

## Duplicates

| Rule | Given                                                                                                        | Do                                            | Then                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| B20  | also the spark `News` at `news`; also the spark `News` at `news-old`                                         | open `Duplicates`                             | it shows `Docs`, `Docs`, `News`, `News`; `Duplicates` counts `2`                                         |
| B21  | also the spark `Start` at `delta/`                                                                           | open `Duplicates`                             | it shows `Delta`, `Start`, `Docs`, `Docs`                                                                |
| B22  | also the spark `One` at `item?id=1`; also the spark `Two` at `item?id=2`                                     | open `Duplicates`                             | it shows `Docs`, `Docs`                                                                                  |
| B23  | `Duplicates` is open                                                                                         | click `Merge all`                             | no dialog; the notification says `2 merged`; `Docs` has the labels `help`, `wiki`; `Duplicates` is open  |
| B24  | `Duplicates` is open                                                                                         | click `Merge all`; click the notification     | `All` is open; `Docs` is lit                                                                             |
| B25  | also the spark `Beta` at `beta?from=mail`; `Duplicates` is open                                              | click `Merge all`                             | no dialog; `Duplicates` is open; the search has the chip `Merged`; beside Undo it says `4 merged into 2` |
| B26  | also the spark `News` at `news`; also the spark `News` at `news-old`; `Duplicates` is open                   | click `Merge all`                             | the dialog is `Merge all`; the question ends `only the newest one is kept.`                              |
| B27  | also the spark `News` at `news`; also the spark `News` at `news-old`; `Duplicates` is open                   | click `Merge all`; click `Cancel`             | it shows `Docs`, `Docs`, `News`, `News`                                                                  |
| B28  | also the spark `News` at `news`; also the spark `News` at `news-old`; `Duplicates` is open                   | click `Merge all`; click `Merge`              | `Duplicates` is open; the search has the chip `Merged`; it shows `Docs`, `News`                          |
| B29  | also the spark `News` at `news`; also the spark `News` at `news-old`; `Duplicates` is open                   | click `Merge all`; click `Merge`; undo        | the search has no chip; it shows `Docs`, `Docs`, `News`, `News`                                          |
| B44  | also the spark `Start` at `delta/`; `Duplicates` is open                                                     | click `Merge all`                             | the sparks are `Alpha`, `Beta`, `Gamma`, `Start`, `Docs`; `Start` is at `delta/`                         |
| B45  | also the spark `Docs` at `docs`; `Duplicates` is open                                                        | click `Merge all`                             | `Docs` is at `docs?from=mail`                                                                            |
| B46  | also the spark `News` at `news?from=mail`; also the spark `Post` at `news`; Edit is on; `Duplicates` is open | mark the sparks `Post`, `News`; click `Merge` | `Post` is at `news?from=mail`                                                                            |
| B47  | also the spark `News` at `news`; also the spark `News` at `news-old`; `Duplicates` is open                   | click `Merge all`; click `Merge`              | `News` is at `news-old`; `Docs` is at `docs?from=mail`                                                   |

## Unlabeled

| Rule | Given                           | Do                                                                                   | Then                                                                                                              |
| ---- | ------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| B30  | `Unlabeled` is open             | click `Label all`; give it `web`; click `Next`; give it `web`; click `Done`          | `Unlabeled` is open; the search has the chip `Labeled`; it shows `Beta`, `Delta`; beside Undo it says `2 labeled` |
| B31  | `Unlabeled` is open             | click `Label all`; give it `web`; click `Next`; click `Done`                         | the notification says `1 labeled`; it shows `Delta`                                                               |
| B32  | `Unlabeled` is open             | click `Label all`; give it `web`; click `Next`; click `Done`; click the notification | `All` is open; `Beta` is lit                                                                                      |
| B33  | Edit is on; `Unlabeled` is open | mark the sparks `Beta`, `Delta`; click `Edit labels`; give it `web`; click `Save`    | `Unlabeled` is open; the search has the chip `Labeled`; it shows `Beta`, `Delta`                                  |

## Empty and Offline

| Rule | Given             | Do                                         | Then                                                                                |
| ---- | ----------------- | ------------------------------------------ | ----------------------------------------------------------------------------------- |
| B34  | `Empty` is open   | click `Delete empty`                       | it asks `Delete 2 views and 2 labels?`                                              |
| B35  | `Empty` is open   | click `Delete empty`; click `Delete`       | the page says `No empty views or labels`; `Delete empty` is off; the list is `news` |
| B36  | `Empty` is open   | click `Delete empty`; click `Delete`; undo | the tiles are `Mine`, `Mine`, `Idle`, `Mine`                                        |
| B37  |                   | visit the spark `Gamma`; open `Offline`    | `Offline` has no count; the page says `Not checked yet`                             |
| B38  | `Offline` is open | check the sparks                           | it shows `Gamma`; `Offline` counts `1`                                              |

## Pages without sparks

| Rule | Given                                          | Do                | Then                                                    |
| ---- | ---------------------------------------------- | ----------------- | ------------------------------------------------------- |
| B39  | the sparks are only `Alpha`                    | open `Duplicates` | the page says `No duplicate sparks`; `Merge all` is off |
| B40  | the sparks are only `Alpha`                    | open `Unlabeled`  | the page says `No unlabeled sparks`; `Label all` is off |
| B41  | the sparks are only `Alpha`; `Offline` is open | check the sparks  | the page says `No offline sparks`                       |
| B42  | `Mine` is open; the window is narrow           |                   | the page says `No sparks`                               |
| B43  | `Unlabeled` is open                            | search for `zzz`  | the page says `No matches`                              |
