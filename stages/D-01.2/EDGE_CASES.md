# R8：反例、边界判定与精确tick手工推演

> **均为待未来实现的期望判定，不是已运行引擎结果。** 假定推荐设计已获未来实现批准；当前D2.2不会表现这些延迟。`tick0`是战斗首次`updateBattle`前；30Hz下每tick `dt=1/30`，`game.tick`先增到1再更新单位。Agent正常在tick1首次判定，以后36tick；CPU每66tick；以下只用所需来源，不把tick1当通用规则。`v`为纸面单调发行号示例；输入坐标/血量是假设初始，不代表游戏现值。部分为了命中不同ETA/同due而给出的位置序列是**合成规则向量**，只验证规则判定，不宣称这些位移能在当前真实移动速度/物理下自然达到，更不是实际模拟结果。

## 1. 32条规则判定案例（正常/边界/冲突/失效/权限/快捷/重演）

|编号/类别|明确初始条件|事件顺序|期望结果（规则判定）|
|---|---|---|---|
|**E01 正常，15m边界**|U为普通存活，距主帅恰15m，旧有效hold；玩家由Agent在tick1|tick1提交合法move到P；无其他令|T=0、delay0、due=tick1；接受后同tick有效，updateUnits tick1按move开始；非延后到tick2。|
|**E02 边界取整**|同上，分别d=25m/85m/120m|tick1各发一条move（可不同U）|delay分别5/32/32tick；due=6/33/33；Math.round正.5向上、cap后不增。|
|**E03 边界，不会早写**|U d25，旧hold；tick1前无其他令|tick1发move P v1；检查tick1–5每步|发令后仅accepted/inTransit：tick1–5 `currentOrder`仍旧、home/target/offset旧；tick6开始才move。|
|**E04 V2原子拒绝**|Agent V2批2条：A合法move(d25)，B focus已死敌/缺target；旧有效hold|tick1提交整批|原V2校验按序仍整批拒；A也不accepted、不分配v/无腿；旧hold/队列不受影响。不得因A合法先调度。|
|**E05 V1逐条拒绝**|Agent V1批2条：A合法group order，B非法action/缺target；旧有效保持|tick1验证|B rejected、A accepted照V1逐条；只有A编腿T1；错误计数/旧结果同原V1语义。|
|**E06 priority与同tick**|U d35(v1 due10)，旧hold；tick1同一V2批提交先后`[priority 10 move A, priority -5 attackMove B]`（两条都针对U）|V2原序原子合法后stable升序：attackMove -5得v1，move10得v2；due都10|tick10按v1 attackMove写后v2 move覆盖；updateUnits只见最终move v2。priority不是按ETA/提交先后；若倒换priority则最终动作相应倒换。|
|**E07 旧先到仍可生效**|U旧hold；tick1发A far d85 v1 due33；tick3边界人工接管后发B near d25 v2 due8|同H04：v2 tick8先effective；A到tick33|B有效后A为stale不写；tick1–7旧/ B有效tick8起。发令/接管都未即时取消A。|
|**E08 新远仍在途不饿死旧**|U旧hold；tick1玩家Agent发A d25 v1 due6；tick2边界接管发B far d85 v2 due34|A先到tick6，B仍pending|tick6 A v1合法生效（epoch1<2但尚无生效新版）；tick6–33执行A；tick34 B v2覆盖。不可因v2在途判A stale。|
|**E09 同due版本碰撞**|U旧hold；tick1发A d45 v1 due15；tick3边界接管发B d41.4 v2 due15（均move不同点）|tick15到期桶按version升序 v1→v2；updateUnits tick15|v1可被记录为短暂effective/overwritten，v2最后写；行为只执行B；不得due相同时按提交逆序让旧赢。|
|**E10 同tick旧到+新发**|tick1发A d40 v1 due12；tick12更新后人工接管（权限即时）|tick12开始A到期effective并updateUnits；tick12后人工发N（此时d仍在约40的delay11区间）v2→due23|A在tick12已真实执行一tick；N accepted在途不即时取消A，A继续至tick22；tick23起N有效覆盖，不回滚既往。新发不擦除已发生效果也不即时换挡。|
|**E11 暂停/墙钟**|U d25 A due=issued+5；tick3后暂停任意10秒/10分钟再恢复|暂停期间无updateBattle/tick；恢复后逐tick|due不按墙钟提前；恢复仍在原tick+5到期；tick计数/pending不丢；暂停时新快捷handle被拒绝。|
|**E12 倍速/渲染**|同E11，60Hz/120Hz或倍速4×|一frame可0/多sim steps；每步仍updateBattle(1/30)|到期/快照/有效顺序同tick序列；低帧不合并乱序；倍速不改变dueTick，只更早墙钟到达；不按presentation dt。|
|**E13 群组异距部分**|同批`unit_order move` U,V,W；发令距离d(U)=10,V=25,W=85；旧均hold|tick1接受同v1，各due1/6/33|tick1 U有效；tick6 V有效（U已在move）；tick33 W有效；不是全组等最大32tick，也不因U先动重算V/W slot。|
|**E14 死亡仅删该腿**|同E13但tick4 updateUnits U被敌杀；V/W仍活|tick4 U死亡；pending U标expired(recipient)；tick6/33照常|U不复活/不写move；V/W按due有效；同令其余不取消、不重算阵位；死亡即时应答与传令无关。|
|**E15 对象目标死vs区域**|旧均hold；U1发`focus`敌E(d25)v1；U2发`volley`区域A(d25)v2；E在A内；tick4 E死|tick6两腿都到期|U1 expired(target)不转火、保持旧hold；U2 volley区域payload仍有效（若弹药>0），自主选当时目标/按规则；不同动作不统一回退。|
|**E16 保护/跟随**|U1普通`protect`友A，U2`follow`；d25 due6；A与主帅tick1–6移动；旧有效hold|tick6到期；A仍活 vs 另一例A tick4死|A活：protect有效后跟随A**当时**pos+现行offset；follow锚主帅当时pos。A若先死：protect腿expired不换人；follow仍有效随活主帅。无冻结发令时锚点。|
|**E17 弹药耗尽**|V2`unit_order volley`弓U d25 due6，发令ammo=1；旧hold；tick3自主射掉最后1箭ammo=0|tick6到期再验|U腿expired(ammo)，不写volley/quick/timer；旧hold/自主近战照旧；不把已射箭或既往自主伤害回滚。V1 group旧路径不做V2 ammo filter则不按此列误拒。|
|**E18 原地停止锚定**|旧move向P；U tick1距帅25，发`holdPosition`v1(due6)，U在tick1–5按旧move到位置X6；另有stopPursuit同构|tick6到期|以**tick6到期当前pos=X6**写home=formationTarget=X6,offset0；不把tick1旧pos冻结、不瞬移回；之后停/行为按hold。stopPursuit同理锚arrival。|
|**E19 集结vs跟随**|主师tick1在C1，tick1发V1 group`regroup`无显式target（或V2有P）d20 due4；主帅tick2–4移到C2；另有unit`follow`|tick4到|regroup freeze发令时P/C1+布局，不追主师C2；follow到期后每tick以当前主帅C2/后继续动态位置。区域/方向不因主师移动重算。|
|**E20 跨域统一版本**|U旧hold+旧formation line；tick1发A `formation square` far d85 v1 due33；tick3边界发B `move` near d25 v2 due8|v2 B先effective tick8；旧formation到tick33|U epochv2>B后，v1 formation整包stale：不改formation/home/target/offset。B move按payload写各字段，未写formation保持B前当时值；不重放旧阵型补写。|
|**E21 阵型中途死人**|U,V,W tick1同发`unit_formation square`，d25 due6，发令时三槽sU,sV,sW；V tick4死|tick6|U,W收到各自冻结formation square/home/target/offset=sU/sW；V不写；不按两名活人重算两槽，不把U/W移到V空洞位置。|
|**E22 squad元数据变化**|runtime squad S含U,V；tick1发`squad_order move` d25v1 due6；tick2 `squad_update`移V加W，或` squad_delete S`|tick6|发令冻结名单U,V：两人仍收、W不收；元数据tick2即时反映新成员/删除，squad_order腿不被修改/取消。死亡U则仅U丢腿。|
|**E23 部分重叠群体**|U,V,W均活；G1旧版v1目标{U,V} far due33；G2新版v2目标{V,W} near due8|tick8 G2；tick33 G1|tick8 V,W effectivev2；tick33 U收G1 effectivev1；V到期版本1<epoch2→整腿stale；W不在G1无腿。不是整组取消或整组同版跨人强制。|
|**E24 qGuard旧角色清除**|旧quick guard={G1,G2}；tick1人工qGuard新chosen={G1,G3}，涉及G2/G3地距不同due9/5；旧有效hold|tick5 G3部分；tick9 G2清除/旧G1 protect等各自|tick1→5前G2仍旧guard角色且不立即null；tick5 G3得guard+offset+protect；tick9 G2清quick生效；G1新protect按自己的due。guardPulseT视觉即时不算战斗写入；若G3有更新v5已生效，旧清除/补丁stale。|
|**E25 qVolley计时相对**|manual player；A/H为shooters发令ammo>0；U1 slot0发令attackTimer=1.0s，U2 timer=.10s；d25 due6；期间tick1–5自主attackTimer减dt|tick1 qVolley接受；tick6达到|到tick6 U1当前约.833s，设min(.833,.25)=.25，**不重写为发令1.0或设.25再“补”等待**；U2仍约0→min(0,.10)=0；targetTimer到tick6置0重新定target；quick volley此刻才生效。等待中已经自射的箭不复原。|
|**E26 切控不删除**|tick1 Agent发A far v1 due33；tick3手动接管无新令；tick5解除回Agent（runtime timer重置）|接管/解除只权限；无新普通令|A仍pending并在tick33可effective（无更大版），不因接管删；解除后当前effective仍旧（若未到则原效）；新Agent快照可能看不到旧pending（记录局限），新令v2若effective后A stale。|
|**E27 高频双击/后发近**|manual；U旧hold；tick2点第一次N1 d40→delay11 due13 v1；tick3连点N2 d25→delay5 due8 v2|tick3同tick边界两次合法接受|N1 pending不取消；N2 due8先v2生效；N1到tick13 stale不写。若N1先due而更晚N2远处，N1可先有效直到N2到；重复不免费撤回/不能提前ETA。|
|**E28 取消/接管权限边界**|manual target draft未提交；另有已accepted pending；暂停中/观战未接管|Esc取消草稿；pause按快捷；观战点击；尝试切负方manual|Esc无命令/无版本/无状态；已accepted不可Esc取消；暂停/观战/红方manual按现许可拒绝，无旁路；切回manual本身不写普通令直到新令到期。|
|**E29 终局清理**|U d85发A v1 due33；tick20敌全灭/红主帅死触发checkBattleEnd|tick20终局；tick33永不到updateBattle|tick20之后A标terminal_discarded，不执行、不改位置/HP/结果；不延迟裁决、不等A；结果锁存/重演也不执行；下次新局空队列。|
|**E30 队列资源/重复幂等**|配置一个明确有限容量Q，已accepted腿占Q-1；新合法指令需2腿（或同deliveryId重复登记）|提交新指令；另一项重复旧deliveryId|容量不足整条/整批明确拒绝，零部分腿，不驱逐任何已接受旧腿、不改它们ETA/epoch；重复同deliveryId已resolved不二次apply，新文本同内容仍新版合法但受容量。|
|**E31 CPU重规划**|CPU控制side；period66；普通group无人为改；首个T1远令due≤32|下一次CPU规划在tick67（原plan时远令已effective）或人为切换残留pending|正常已effective，dedupe读自己最后意图不重复；若模拟残留pending（如未来节拍不同）仍只按统一准入，不用重issue即时cancel旧；commander.aiTarget仍即时不属普通T1。|
|**E32 重演/身份**|D2.2旧record identity d2.2-m02；新T1 record同seed/事件；另一个新record被篡改queuedue|新页面试播旧/篡改；按新记录重演|旧record incompatible不重标/不重演；新同输入得同due/epoch/ledger与结果；篡改due/payload与重算不符报告差异、不改原记录。Agent首轮无pending字段，策略不改。|

> 计数：E01–E32为32条，覆盖≥20要求，其中E06/E21/E24/E30等是可落地D-01.3判定测试的纸面规格；未来实现才有实际测试结果。

## 2. 十条精确tick手工推演

统一假设：30Hz；无其他令/无其他随机事件影响这些单位的死亡/目标；`v`串单调；玩家由Agent除注明接管/人工外；`旧hold`指发令前U的有效action hold。位置仅给x/z（z=0）。若同tick多个到期，实际读状态在Arrival阶段，updateUnits之前全部排完；以下“effective tick”是写入/可被本tick行为读取的tick。这些是算盘推演，非实验日志。

### H01 15m→0tick即到

- **初态：** `tick0`，U存活普通在x=10，主师(0,0)，d=10；旧hold。
- **事件：** tick1（elapsed1/30）player Agent接受`unit_order move target(20,0)`，v1。
- **算：** max(0,10−15)=0→T0→round0=0→due=1+0=1。
- **逐tick：** tick1验证/accepted后同一发送位置Arrival；`currentOrder=move v1`、home/target/offset冻结为发令布局，updateUnits tick1读到move并本tick开始移动。tick2无pending，继续。不是tick2生效。

### H02 d25正延迟，旧令继续到到期前

- **初态：** tick0 U x=25，主师0，d25；旧hold（无任何提前新状态）。
- **事件：** tick1 player Agent接受move→(30,0)，v1。
- **算：** T=(25−15)×.015=.15s→×30=4.5→Math.round=5→due=1+5=6。
- **逐tick：**
  - tick1 accepted；v1腿pending；`currentOrder`仍旧hold，所有move拟写home/target/offset不在live；updateUnits tick1旧hold。
  - tick2–5：due6未到，每tick updateUnits仍旧hold/自主反应，无待生效；UI只显示在途。
  - tick6开始（tick++后早于updateAI/Agents）：v1通过存活/epoch(初值<1)，原子写move；`currentOrder.version=1`；updateUnits tick6按move执行。此后不再因该腿重复写。若tick5死亡则tick5即expired不tick6写。

### H03 d85封顶到32tick

- **初态：** tick0 U x=85，主师0，d85；旧hold。
- **事件：** tick1 player Agent接受move target(70,0)，v1。
- **算：** max(0,70)=70×.015=1.05s，min1.05=1.05；×30=31.5→round32→due=33。
- **逐tick：** tick1–32旧hold在U每次updateUnits继续；pending在tick33前不写。tick33开始write/effective；tick33–36按move，tick37下一Agent快照看到currentOrder move v1，无自己在途。若误用floor会31→错误；若截断85先于算式会错32语义。

### H04 新近令先到、旧远令最后stale

- **初态：** tick1 U x=85，主师0，旧hold；player Agent；tick1发A `move→(60,0)` d85 v1。
- **事件：** 算A due1+32=33。tick1–3执行旧hold。tick3更新完成后玩家切manual（权限即时，不删A）；主师/U此时d25（例如主师移到x=60），tick3边界人工发N `holdPosition` v2。
- **算：** N d25→delay5→due=3+5=8。
- **逐tick：** tick3切控manual锁+接受N v2 pending，A v1仍pending/旧hold。tick4–7旧hold（N未到）。tick8开始N到期，epoch初值<2，合法写hold：home=formationTarget=U在tick8开始pos，offset0，epoch=2；updateUnits tick8按N安位。tick9–32N持续有效。tick33 A到期，version1<epoch2→Stale整腿丢弃，不改行动/home，也不“重新执行旧move”。最终A从未effective，N自tick8有效。

### H05 新远令未到不压制旧近令先有效

- **初态：** tick1 U x=25，主师0，旧hold；player Agent。
- **事件：** tick1发A `move→(35,0)` d25 v1；due6。tick1–2旧hold。tick2更新后玩家切manual（主师此时d85，如主师(-50,0),U25），tick2边界人工发B `move→(-30,0)` v2；算B delay32→due=2+32=34。
- **逐tick：** tick2 B v2 pending、A仍pending。tick3–5旧hold。tick6 A到期：epoch0<1，虽已存在v2 pending但未effective，故合法写move v1/epoch1；updateUnits tick6–33按A移动（A不被饿死）。tick34开始B到达，version2>epoch1合法write/effective；`currentOrder=B v2`，epoch2；updateUnits tick34按B。旧A已effective记录被Overwritten，不回滚位置。

### H06 同tick到期，先低版后高版

- **初态：** tick1 U x=45，主师x=0，旧hold；player Agent；发A `move→(50,0)`，d45，v1。
- **事件：** A delay=round((45−15)*.015*30)=round13.5=14→due1+14=15。合成位置序列（规则向量，不宣称现实速度可达）：tick3更新后manual接管，给定U仍x=45、主帅此时x=3.6，d=41.4；tick3边界发B `attackMove→(55,0)`，v2。B计算(41.4−15)*.45=11.88→round12→due3+12=15。
- **逐tick：** tick1–14 A/B都在途，无effective新写，旧hold每tick。tick15开始到期列表：同due按version asc→先v1 A，存活/epoch0<1→写move、epoch1；再v2 B，epoch1<2→写attackMove、epoch2；`currentOrder=B v2`。updateUnits tick15只读到最终B，不执行中间move。审计可为A记applied_then_overwritten(同tick)；若实现选择同tick预淘汰旧但最终状态必须仍B，不得把短命A当最终/不产生旧覆盖新。B v2在epoch2有效。

### H07 旧到与新发同tick：先旧执行，再新即时覆盖

- **初态：** tick1 U x=40，主师0，旧hold；player Agent；tick1发A `move→(45,0)` d40 v1。
- **事件：** A delay=round((40−15)*.45)=round11.25=11→due=12。tick1–11旧hold，A pending。tick12开始A到达→合法effective v1；tick12 updateUnits按A移动一tick。tick12完成后玩家切manual并发N `move→(38,0)`，主师仍未0、U在x≈40（d≈40，delay=round((40−15)*.45)=11）；issuedTick=12→due=23、v2。
- **逐tick：** tick12 start A生效，tick12 update按A已发生；tick12边界N accepted v2在途，不即时覆盖A；tick13–22 A继续有效/移动（N在途）；tick23开始N到期v2>epoch1→覆盖，updateUnits tick23起按N。A在tick12的已发生移动/耗时不回滚；同一`game.tick=12`有旧到达+新发，但新发尚未生效；若新T0在更新前生效则旧到时会stale，事件子顺序必须明确。

### H08 死亡只失效该腿，其他同令仍到

- **初态：** tick0 U x=25,V x=25，主师0，均旧hold；tick1 player Agent一条`unit_order move→(35,0)`收件人U,V，同v1；两者d25→delay5→同due=6。
- **事件：** tick1–3仍old。tick4 updateUnits时敌攻击结算令U死亡（例如先有箭/近战事件），V仍活；pendingU/V同在。tick4死亡事件即时把U腿标Expired(recipient_dead)。V腿未到继续pending。
- **逐tick：** tick4起U.dead不得再成为存活recipient/不再移动，U payload不写；V tick4–5旧hold。tick6开始V到期，epoch<1、活→写move/effective；updateUnits tick6 V按move，U保持死亡无状态。这同一v1指令最终U expired tick4，V effective tick6；不整组取消、v1版本仍给V。

### H09 对象失效不转火；区域同一时刻仍继续

- **初态：** tick1主师0；U1 x=25使命`focus`敌E(unitId E)，U2为archer x=25有弹使命`volley`区域A(x=40,z0,radius16)；两命令均法定V2 unit_order，各自v1/v2（同一批priority顺序随意仅举例），旧hold；d25→due6。
- **事件：** tick1接受两腿，均pending；tick1–5旧hold/自主。tick4 updateUnits中E被其它友军杀（E.dead=true）。tick6开始两腿到期。
- **逐tick：** U1 focus先验recipient活，但对enemy E不再活→Expired(target)；不写focus/不选别的敌，currentOrder仍旧hold、旧epoch不变。U2 leg区域目标x40/radius16仍有效、archer仍活且有弹→通过，v2写入更U2epoch；updateUnits tick6按volley并自主选当时在区域/射程的活目标（可无目标则按旧行为），不因E死整体expire。两动作不同规则明确。

### H10 阵型冻结槽、中途人员死亡不重排

- **初态：** tick0 U在(20,0),V(21,0),W(22,0)距主师0约d20–22；均旧line；tick1 player Agent V2 `unit_formation` square on [U,V,W]（或相应的手选阵型命令），v1。发令时公式逐人：d20→delay round2.25=2→due3(U)；d21→(6*.45=2.7)→3→due4(V)；d22→7*.45=3.15→3→due4(W)。发令时冻结square槽：sU,sV,sW及offset相对发令质心(21,0)与side朝向；3人不同due，不是同到。
- **事件：** tick2 updateUnits中V被敌杀。U due3，W due4；V due4前已死应标expired。
- **逐tick：** tick1新阵型仅pending，live formation/home/target/offset仍line/旧槽；tick2 V死亡，V腿expired(recipient_dead)不写。tick3开始U到期（d20 delay2→3），v1合法→仅U写冻结square sU/offsetU，epochU=1；updateUnits tick3 U以square槽。tick4开始 W到期，V不处理；W活→写其发令时sW/square/offsetW（相对原发令质心，不按U,W两人重算），epochW=1。最终U,W square原槽、中间V空位；没有第三单位补位，U不会被tick4重排。注意逐人delay取整使U/W不同tick，正好检验“群体不是单due”。

## 3. 未来如何从纸面变证据

以上32例与10推演是D-01.3的候选黄金规格；必须由经批准新原型逐条运行验证、记录实际规则身份/输入/期望差异。目前没有任何引擎运行、统计显著性或胜率结论。特别是H06“较旧短暂apply再被同tick高版覆盖”的实现方式可在不改变最终可观察行为/审计要求下优化，但必须明确并验证；本设计不声称实际跑过。验证计划见[VALIDATION_PLAN.md](VALIDATION_PLAN.md)。
