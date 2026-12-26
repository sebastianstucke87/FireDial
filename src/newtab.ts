// FireDial new tab page.

import './start.ts'
import { setUpState } from './page/state.ts'
import { setUpBack } from './page/back.ts'
import { setUpTiles } from './page/tiles.ts'
import { setUpSidebar } from './page/sidebar.ts'
import { setUpDragging } from './page/dragging.ts'
import { setUpSearchbox } from './page/searchbox.ts'
import { setUpOptions } from './page/options.ts'
import { setUpTransfer } from './page/transfer.ts'
import { setUpContextmenu } from './page/contextmenu.ts'
import { setUpSparkdialog } from './page/sparkdialog.ts'
import { setUpBar } from './page/bar.ts'
import { setUpBox } from './page/box.ts'
import { setUpInput } from './page/input.ts'
import { init, setUpStart } from './page/start.ts'
import { setUpSiteicons } from './page/siteicons.ts'
import { setUpChecking } from './page/checking.ts'
import { setUpLabeldialog } from './page/labeldialog.ts'
import { setUpViewdialog } from './page/viewdialog.ts'
import { setUpQuestions } from './page/questions.ts'
import { setUpWelcome } from './page/welcome.ts'

// In this order: listeners on the document run in the order they are added.
setUpState()
setUpBack()
setUpTiles()
setUpSidebar()
setUpDragging()
setUpSearchbox()
setUpOptions()
setUpTransfer()
setUpContextmenu()
setUpSparkdialog()
setUpBar()
setUpBox()
setUpInput()
setUpStart()
setUpSiteicons()
setUpChecking()
setUpLabeldialog()
setUpViewdialog()
setUpQuestions()
setUpWelcome()

void init()
