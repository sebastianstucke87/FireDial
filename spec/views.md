# Views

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

## A view and its label

| Rule | Given      | Do                                 | Then                                                                |
| ---- | ---------- | ---------------------------------- | ------------------------------------------------------------------- |
| V1   | Edit is on | drag the spark `Delta` onto `Mine` | `Delta` has the labels `Mine`                                       |
| V2   | Edit is on | rename `news` to `press`           | the list is `press`, `Mine`; `Alpha` has the labels `press`         |
| V3   | Edit is on | rename `news` to `press`; undo     | the list is `news`, `Mine`; `Alpha` has the labels `news`           |
| V5   | Edit is on | rename `Mine` to `Work`            | the list is `news`, `Work`; the filter of `Work` is `+Work`         |
| V6   |            | add the view `Work`                | the list is `news`, `Mine`, `Work`; the filter of `Work` is `+Work` |
| V47  |            | click the + of the sidebar         | the new row asks for `Add view`                                     |
| V7   |            | add the view `web`                 | `web` is open; it shows `Beta`, `Gamma`                             |

## Deleting a view

| Rule | Given                      | Do                                                                                 | Then                                                                         |
| ---- | -------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| V8   |                            | in the menu of the view `news` pick `Delete`                                       | the dialog is `Delete view`; the list is `news`, `Mine`                      |
| V4   |                            | in the menu of the view `news` pick `Delete`; click `Delete view`                  | the list is `Mine`; `Alpha` has the labels `news`                            |
| V9   |                            | in the menu of the view `news` pick `Delete`; click `Delete view and sparks`       | the list is `Mine`; the sparks are `Beta`, `Delta`                           |
| V10  | `news` also filters `+web` | in the menu of the view `news` pick `Delete`; click `Delete view and sparks`       | the sparks are `Delta`                                                       |
| V11  |                            | in the menu of the view `news` pick `Delete`; click `Delete view and sparks`; undo | the list is `news`, `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta` |

## Deleting in the dialog

| Rule | Given      | Do                                                                                                    | Then                                                                         |
| ---- | ---------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| V51  | Edit is on | in the menu of the view `news` pick `Edit view`; click `Delete`                                       | the dialog is `Delete view`; the list is `news`, `Mine`                      |
| V52  | Edit is on | in the menu of the view `news` pick `Edit view`; click `Delete`; click `Delete view`                  | the list is `Mine`; `Alpha` has the labels `news`                            |
| V53  | Edit is on | in the menu of the view `news` pick `Edit view`; click `Delete`; click `Delete view and sparks`; undo | the list is `news`, `Mine`; the sparks are `Alpha`, `Beta`, `Gamma`, `Delta` |
| V54  | Edit is on | in Edit view of `Mine` type the name `Work`; click `Delete`; click `Delete view`; undo                | the list is `news`, `Mine`                                                   |

## Merging views

| Rule | Given                                                          | Do                                           | Then                                                                                      |
| ---- | -------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| V12  | Edit is on; drag the spark `Delta` onto `Mine`; `news` is open | mark the view `Mine`; click `Merge`          | the list is `news`; it shows `Alpha`, `Gamma`, `Delta`                                    |
| V13  | Edit is on; drag the spark `Delta` onto `Mine`; `news` is open | mark the view `Mine`; click `Merge`          | `Alpha` has the labels `news`; `Delta` has the labels `Mine`; there is the label `Mine`   |
| V14  | Edit is on; `news` is open                                     | mark the view `Mine`; click `Merge`          | the filter of `news` is `+news`, `+Mine`                                                  |
| V15  | Edit is on; `news` is open                                     | mark the view `Mine`; click `Merge`; undo    | the list is `news`, `Mine`; the filter of `news` is `+news`                               |
| V16  | `news` also filters `+web`; `news` matches all; Edit is on     | mark the view `Mine`; click `Merge`          | a notification comes; the list is `news`, `Mine`; the filter of `news` is `+news`, `+web` |
| V17  | `news` matches all; Edit is on; `news` is open                 | mark the view `Mine`; click `Merge`          | the list is `news`                                                                        |
| V40  | Edit is on                                                     | mark the views `Mine`, `news`; click `Merge` | the list is `Mine`; the filter of `Mine` is `+Mine`, `+news`                              |

## Nothing disappears by itself

| Rule | Given                                                          | Do                                             | Then                                                         |
| ---- | -------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| V18  | Edit is on; drag the spark `Delta` onto `Mine`; `Mine` is open | in the menu of the spark `Delta` pick `Delete` | the list is `news`, `Mine`; `Mine` is open; it shows nothing |
| V19  |                                                                | reload                                         | the list is `news`, `Mine`                                   |

## Removing a spark from a view

| Rule | Given                                                          | Do                                                       | Then                                                                                                 |
| ---- | -------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| V20  | Edit is on; drag the spark `Delta` onto `Mine`; `Mine` is open | in the menu of the spark `Delta` pick `Remove from Mine` | it shows nothing; `Delta` has the labels nothing; the list is `news`, `Mine`                         |
| V21  | `news` is open                                                 | in the menu of the spark `Gamma` pick `Remove from news` | it shows `Alpha`; `Gamma` has the labels `web`                                                       |
| V22  | `news` also filters `+web`                                     | in the menu of the spark `Gamma` pick `Remove from news` | it shows `Alpha`, `Beta`, `Gamma`; `Gamma` has the labels `web`; the notification says `still shown` |

## Match any, Match all

| Rule | Given                                                      | Do          | Then                                                 |
| ---- | ---------------------------------------------------------- | ----------- | ---------------------------------------------------- |
| V23  | `news` also filters `+web`                                 | open `news` | it shows `Alpha`, `Beta`, `Gamma`                    |
| V24  | `news` also filters `+web`; `news` matches all             | open `news` | it shows `Gamma`                                     |
| V25  | `news` also filters `-web`                                 | open `news` | it shows `Alpha`                                     |
| V26  | `news` also filters `+web`; `news` filters no more `+news` | open `news` | it shows `Beta`, `Gamma`; the list is `news`, `Mine` |

## Add view from a search

| Rule | Given                             | Do                                                                                                                                    | Then                                                                            |
| ---- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| V27  |                                   | search `+web`; add a view from the search                                                                                             | the list is `news`, `Mine`, `web`; `web` is open; the filter of `web` is `+web` |
| V28  |                                   | search `alp`; add a view from the search                                                                                              | the list is `news`, `Mine`, `alp`; `alp` is open; it shows `Alpha`              |
| V29  |                                   | search `+news`; search `+web`; add a view from the search                                                                             | it shows `Gamma`                                                                |
| V30  | Edit is on                        | search `+web`; add a view from the search; open `All`; list the labels; drag the spark `Delta` onto `web`; list the views; open `web` | it shows `Beta`, `Gamma`, `Delta`                                               |
| V48  | the labels are listed             | search `+web`; add a view from the search; list the views                                                                             | the list is `news`, `Mine`, `web`; `web` is open                                |
| V49  | the labels are listed; Edit is on | search `+web`; add a view from the search; list the views                                                                             | the list is `news`, `Mine`, `web`; `web` is open                                |

## The order of the views

| Rule | Given                             | Do                                                        | Then                                                             |
| ---- | --------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------- |
| V31  | Edit is on                        | add the view `Abc`                                        | the list is `news`, `Mine`, `Abc`; the views are sorted `Custom` |
| V32  | Edit is on; add the view `Abc`    | sort the views by `Name`                                  | the list is `Abc`, `Mine`, `news`                                |
| V33  | Edit is on; add the view `Abc`    | sort the views by `Name`; sort the views by `Custom`      | the list is `news`, `Mine`, `Abc`                                |
| V34  | Edit is on; add the view `Abc`    | sort the views by `Name`; drag the view `news` onto `Abc` | the list is `news`, `Abc`, `Mine`; the views are sorted `Custom` |
| V50  | the labels are listed; Edit is on | sort the views by `Name`; list the views                  | the list is `Mine`, `news`; the views are sorted `Name`          |

## Two views of the same name

The second `news` also filters `+web`, to tell the two apart.

| Rule | Given                                                      | Do                                                                                   | Then                                                                                                                                         |
| ---- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| V35  |                                                            | add the view `news`                                                                  | the list is `news`, `Mine`, `news`                                                                                                           |
| V36  | add the view `news`; the second `news` also filters `+web` | open the first view `news`                                                           | it shows `Alpha`, `Gamma`                                                                                                                    |
| V37  | add the view `news`; the second `news` also filters `+web` | open the second view `news`                                                          | it shows `Alpha`, `Beta`, `Gamma`                                                                                                            |
| V38  | add the view `news`; Edit is on                            | rename the second view `news` to `Work`                                              | the list is `news`, `Mine`, `Work`; the filter of `Work` is `+news`, `+Work`; the filter of `news` is `+news`; `Alpha` has the labels `news` |
| V39  | add the view `news`; the second `news` also filters `+web` | in the menu of the first view `news` pick `Delete`; click `Delete view`; open `news` | the list is `Mine`, `news`; it shows `Alpha`, `Beta`, `Gamma`                                                                                |

## Any text is a name

| Rule | Given      | Do                                                                                           | Then                                                                                   |
| ---- | ---------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| V41  | Edit is on | add the view `<img src=x>`; add the view `red, blue`; add the view `'; DROP TABLE x`; reload | the list is `news`, `Mine`, `<img src=x>`, `red, blue`, `'; DROP TABLE x`              |
| V42  | Edit is on | empty the name of the view `Mine`                                                            | the list is `news`, `Mine`                                                             |
| V43  | Edit is on | in Edit view of `Mine` empty the name; click `Save`                                          | Edit view says `Add a name`; the list is `news`, `Mine`                                |
| V44  | Edit is on | rename `Mine` to a name of 401 characters                                                    | the notification says `Names can't be over 400 characters`; the list is `news`, `Mine` |
| V45  | Edit is on | in Edit view of `Mine` type a name of 401 characters; click `Save`                           | Edit view says `Names can't be over 400 characters`; the list is `news`, `Mine`        |
| V46  | Edit is on | add a view with a name of 401 characters                                                     | the notification says `Names can't be over 400 characters`; the list is `news`, `Mine` |
