<?php
// Автотести технологічного розкрою металочерепиці (ТЗ «технологічно коректний розкрій», розділ 11).
// Запуск: php backend/tests/run.php   (без БД і без сторонніх бібліотек)
declare(strict_types=1);

require_once __DIR__ . '/../src/core/geometry/GeometryEngine.php';
require_once __DIR__ . '/../src/core/calculation/SheetLayoutEngine.php';

use RoofCalc\Core\Calculation\MetalTileProfile as P;
use RoofCalc\Core\Calculation\SheetLayoutEngine as E;

$fail = 0; $n = 0;
function ok(bool $c, string $name) { global $fail, $n; $n++; if ($c) echo "  ✓ $name\n"; else { $fail++; echo "  ✗ $name\n"; } }
function eq($a, $b, string $name) { ok($a === $b, $name . ($a === $b ? '' : ' — отримано ' . json_encode($a) . ', очікувалось ' . json_encode($b))); }

// Профіль за правилом користувача: крок 350, ±50 мм від штампа різати не можна → зона 50…300
$p = new P(['moduleStepMm' => 350, 'moduleOriginMm' => 0, 'stampGapMm' => 50, 'minLengthMm' => 400, 'maxLengthMm' => 8000, 'lengthIncrementMm' => 10]);

echo "Модуль і залишок\n";
eq(P::positiveModulo(-10, 350), 340, 'positiveModulo(-10) = 340 (не −10)');
eq(P::positiveModulo(700, 350), 0, 'positiveModulo(700) = 0');
eq($p->cutZonesMm, [[50, 300]], 'зона різу 50…300 з правила ±50');

echo "Різ у зоні / на межі / поза зоною\n";
ok($p->isValid(2190), '2190 (r=90) — усередині зони');
ok($p->isValid(1450) && $p->isValid(1700), '1450 (r=50) і 1700 (r=300) — рівно на межах, допустимо');
ok(!$p->isValid(1440), '1440 (r=40) — поза зоною');
ok(!$p->isValid(1710), '1710 (r=310) — поза зоною');
$v = $p->validateFactoryLength(1440);
eq($v['errorCodes'], [P::ERR_STAMP_ZONE], 'код помилки STAMP_ZONE');
eq([$v['nearestValidShorterMm'], $v['nearestValidLongerMm']], [1350, 1450], 'найближчі допустимі: 1350 / 1450 (1400 — рівно на штампі)');

echo "Допуск різу звужує зону\n";
$pt = new P(['moduleStepMm' => 350, 'stampGapMm' => 50, 'cuttingToleranceMm' => 5, 'minLengthMm' => 400, 'maxLengthMm' => 8000]);
ok(!$pt->isValid(1450) && $pt->isValid(1455), 'з допуском 5 мм: 1450 ні, 1455 так');

echo "Кілька зон у модулі\n";
$pm = new P(['moduleStepMm' => 350, 'cutZonesMm' => [[60, 120], [200, 280]], 'minLengthMm' => 400, 'maxLengthMm' => 8000]);
ok($pm->isValid(1460) && $pm->isValid(1600), '1460 (r=60) і 1600 (r=200) — у різних зонах');
ok(!$pm->isValid(1550), '1550 (r=150) — між зонами, недопустимо');
eq($pm->ceilValid(1550), 1600, 'ceil(1550) → 1600 (початок наступної зони)');

echo "Мінімальна / максимальна довжина, дискретність\n";
eq($p->validateFactoryLength(395)['errorCodes'], [P::ERR_TOO_SHORT, P::ERR_INCREMENT, P::ERR_STAMP_ZONE], '395 — коротко, не кратно 10, біля штампа');
eq($p->validateFactoryLength(8100)['errorCodes'], [P::ERR_TOO_LONG], '8100 — лише довше максимальної');
$px = new P(['moduleStepMm' => 350, 'stampGapMm' => 50, 'minLengthMm' => 400, 'maxLengthMm' => 7740, 'lengthIncrementMm' => 10]);
eq($px->ceilValid(7710), null, 'Lmax 7740: допустимої ≥ 7710 немає (7750 > Lmax) → null');
eq($p->ceilValid(100), 400, 'ceil(100) → Lmin 400 (r=50)');
$f = $p->findValidFactoryLengths(2490);
eq([$f['factoryLengthMm'], $f['trimMm']], [2500, 10], 'потрібно 2490 → заводська 2500, підрізка 10');
ok($f['factoryLengthMm'] >= 2490, 'заводська довжина не коротша за потрібну');

echo "Приклад ската 7000×4000 (довжини з ТЗ)\n";
foreach ([2490 => false, 2190 => true, 1630 => true, 1550 => true, 1090 => false, 700 => false] as $L => $exp) {
    $v = $p->validateFactoryLength($L);
    ok($v['valid'] === $exp, sprintf('%d: r=%d — %s; найближчі %s / %s', $L, $v['modulePositionMm'], $exp ? 'допустимо' : 'недопустимо',
        $v['nearestValidShorterMm'] ?? '—', $v['nearestValidLongerMm'] ?? '—'));
}

// ---------- Движок укладки з технологічним рівнем ----------
$mat = ['type' => 'tile', 'name' => 'Модерн', 'full_width' => 1180, 'useful_width' => 1100, 'length_overlap' => 150,
        'wave_step' => 350, 'min_length' => 400, 'max_length' => 3000, 'round_step' => 10, 'stamp_gap' => 50];
$poly = [[0, 0], [7000, 0], [3000, 4000], [0, 4000]];   // фронтон 4, конек 3, хребет 5.657, карниз 7 м
$calc = function (array $slopeExtra = [], array $matExtra = []) use ($mat, $poly) {
    $s = array_merge(['polygon_points' => $poly, 'holes' => [], 'eave_overhang' => 50, 'ridge_gap' => 0, 'laying_direction' => 'right_left'], $slopeExtra);
    return (new E(array_merge($mat, $matExtra), $s))->calculate();
};
// Покриття без зазорів: у кожній точці ската (крок 10 мм) об'єднання листів, що фізично її закривають
// (повна ширина з нахлестом у бік «lap»), суцільно закриває висоту від карниза до верху ската.
$covered = function (array $r) use ($poly) {
    for ($x = 5; $x < 7000; $x += 10) {
        $top = $x <= 3000 ? 4000 : (int)floor(4000 * (7000 - $x) / 4000);
        $iv = [];
        foreach ($r['placements'] as $q) {
            $ov = $q['full_width'] - $q['useful_width'];
            [$a, $b] = ($q['lap'] ?? 'right') === 'left' ? [$q['x'] - $ov, $q['x'] + $q['useful_width']] : [$q['x'], $q['x'] + $q['full_width']];
            if ($x >= $a && $x <= $b) $iv[] = [$q['y'], $q['y'] + $q['length']];
        }
        usort($iv, function ($p, $q) { return $p[0] <=> $q[0]; });
        $reach = 0;
        if (!$iv || $iv[0][0] > 0) return "x=$x: низ не закритий";
        foreach ($iv as [$y0, $y1]) { if ($y0 > $reach + 1) return "x=$x: зазор на висоті $reach"; $reach = max($reach, $y1); }
        if ($reach < $top - 1) return "x=$x: верх $reach < $top";
    }
    return null;
};

echo "Діагональний скат\n";
$r = $calc();
ok(!empty($r['tech_ok']), 'усі заводські заготовки проходять перевірку');
$bad = array_filter($r['placements'], function ($q) { return !empty($q['tech_err']); });
eq(count($bad), 0, 'немає листів з технологічною помилкою');
eq($covered($r), null, 'скат покритий без зазорів');
ok($r['joint_y_mm'] !== null, 'скат довший за лист — є лінія стику (горизонтальний нахлест рядів)');

echo "Автоматичне подовження — завжди (перемикача немає)\n";
$on  = $calc(['joint_y' => 2060]);   // без підгонки верхні листи були б 2090 / 2100 мм — на штампі
ok(!empty($on['tech_ok']), 'лінія 2.060 — верхні листи подовжено до допустимих');
$tops = array_values(array_filter($on['placements'], function ($q) { return $q['row_index'] === 1; }));
ok($tops && !array_filter($tops, function ($q) { return in_array($q['length'], [2090, 2100], true); }), 'жодного листа 2090 / 2100 мм (різ на штампі)');
$old = $calc(['snap_off' => 1, 'joint_y' => 2060]);   // старе збережене «Snap вимкнено» ігнорується
ok(!empty($old['tech_ok']), 'збережене раніше snap_off не вимикає подовження');
eq($covered($on), null, 'покриття без зазорів');
$v = $p->validateFactoryLength(2100);
ok(!$v['valid'] && strpos($p->reason($v), 'від лінії штампа') !== false, 'причина для недопустимої довжини: «рез за N мм від лінії штампа»');

echo "Переміщення лінії стику в обидва боки, сусідні листи\n";
foreach ([1800, 1950, 2400, 2600] as $j) {
    $q = $calc(['joint_y' => $j]);
    ok(!empty($q['tech_ok']) && $covered($q) === null, "лінія {$j}: усі листи допустимі, покриття без зазорів");
}
$allOk = true; $cnt = 0;
foreach ([[], ['laying_direction' => 'left_right'], ['layout_shift' => 370], ['v_shift' => 120]] as $ex) {
    for ($j = 1500; $j <= 2900; $j += 10) { $q = $calc(array_merge($ex, ['joint_y' => $j])); $cnt++; if (empty($q['tech_ok']) || $covered($q) !== null) { $allOk = false; echo "    збій: " . json_encode($ex) . " лінія $j\n"; break 2; } }
}
ok($allOk, "перебір {$cnt} положень лінії (крок 10 мм, напрямок, зсуви): усі листи допустимі, без зазорів");
$a = $calc(['joint_y' => 2000]); $b = $calc(['joint_y' => 2300]);
ok(json_encode(array_column($a['placements'], 'length')) !== json_encode(array_column($b['placements'], 'length')), 'зсув лінії перераховує довжини сусідніх листів');

echo "Відсутність числового дрейфу (багаторазове перетягування туди-назад)\n";
$ref = json_encode(array_column($calc(['joint_y' => 2190])['placements'], 'length'));
$same = true;
for ($i = 0; $i < 20; $i++) { $calc(['joint_y' => 2190 + ($i % 2 ? 37 : -53)]); if (json_encode(array_column($calc(['joint_y' => 2190])['placements'], 'length')) !== $ref) $same = false; }
ok($same, 'після 20 переміщень і повернення — ті самі довжини (відновлення стану після відміни)');

echo "Правило вимкнено в картці (0) — розрахунок як раніше\n";
$plain = $calc(['joint_y' => 2190], ['stamp_gap' => 0]);
ok(!isset($plain['tech']), 'без правила штампа результат без технологічного блоку');

echo "Хибний крок хвилі в картці (10 мм) — правило не застосовується, є попередження\n";
$w10 = $calc(['joint_y' => 2880], ['wave_step' => 10, 'length_overlap' => 70]);
ok(!isset($w10['tech']) && empty($w10['tech_errors']), 'крок 10 мм: немає хибних «рез за 0 мм від лінії штампа»');
ok((bool)array_filter($w10['warnings'], function ($w) { return strpos($w, 'Крок хвилі') !== false; }), 'попередження про невірний крок хвилі');
ok(\RoofCalc\Core\Calculation\MetalTileProfile::fromMaterial(['type' => 'tile', 'wave_step' => 350, 'stamp_gap' => 200]) === null, 'відступ ≥ половини кроку — зону не побудувати, правило не діє');

echo "Виріз біля карниза — листи над ним коротшають знизу (як у КП)\n";
$hp = ['type' => 'falts', 'full_width' => 1100, 'useful_width' => 1050, 'length_overlap' => 0, 'min_length' => 300, 'max_length' => 7000, 'round_step' => 50];
$hs = ['polygon_points' => [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], 'holes' => [[[1000, 0], [5000, 0], [3000, 1000]]], 'eave_overhang' => 0, 'ridge_gap' => 0, 'laying_direction' => 'left_right'];
$hr = (new E($hp, $hs))->calculate();
$mid = array_values(array_filter($hr['placements'], function ($q) { return $q['x'] >= 2000 && $q['x'] + 1050 <= 4000; }));
ok($mid && $mid[0]['y'] > 400 && $mid[0]['length'] < 3600, 'лист над вирізом починається над ним і коротший за повний');
$edge = array_values(array_filter($hr['placements'], function ($q) { return $q['x'] < 1000; }));
ok($edge && $edge[0]['y'] <= 0, 'лист поруч із вирізом — від карниза');

echo "Як у «Кровля Профи»: скат 3 із файлу замовлення (фальц, ПК 50, округлення 50)\n";
$kpM = ['type' => 'falts', 'full_width' => 1100, 'useful_width' => 1065, 'length_overlap' => 0, 'join_overlap' => 200, 'min_length' => 300, 'max_length' => 7000, 'round_step' => 50];
$kpS = ['polygon_points' => [[16950, 0], [0, 0], [5830, 6400], [11130, 6400]], 'holes' => [[[11350, 0], [5700, 0], [8530, 1100]]],
        'eave_overhang' => 0, 'ridge_gap' => 50, 'laying_direction' => 'left_right'];
$kr = (new E($kpM, $kpS))->calculate();
usort($kr['placements'], function ($a, $b) { return $a['x'] <=> $b['x']; });
eq(array_column($kr['placements'], 'length'), [1200, 2350, 3550, 4700, 5850, 6350, 6100, 5700, 5700, 6100, 6350, 5750, 4550, 3400, 2250, 1050],
   'довжини листів збігаються з КП (ПК лише біля конька, смуга нахлесту, виріз біля карниза)');
$kr7 = (new E($kpM, ['polygon_points' => [[0, 0], [1500, 0], [4334, 3100], [2834, 3100]], 'holes' => [], 'eave_overhang' => 0, 'ridge_gap' => 50, 'laying_direction' => 'right_left']))->calculate();
eq(count($kr7['placements']), 4, 'скат-паралелограм: 4 листи, без зайвого листа на гострий кут 4 см');

echo "Нижній лист — цілі модулі без довгого хвоста\n";
// Ендова: низ лівих колонок піднімається діагоналлю, скат вищий за Lmax → два ряди.
// Кожен нижній лист = хвиля × n + ПЗ (за останнім штампом лише нахлест), стик на одній лінії.
$vr = (new E(array_merge($mat, ['max_length' => 6000]), ['polygon_points' => [[0, 3000], [3000, 0], [9000, 0], [9000, 9000], [0, 9000]],
    'holes' => [], 'eave_overhang' => 50, 'ridge_gap' => 0, 'laying_direction' => 'right_left']))->calculate();
$low = array_values(array_filter($vr['placements'], function ($q) { return $q['row_index'] === 0; }));
ok(count($low) === 9 && !array_filter($low, function ($q) { return ($q['length'] - 150) % 350 !== 0; }),
   'усі 9 нижніх листів стандартні: ' . implode(', ', array_column($low, 'length')));
ok(count(array_unique(array_map(function ($q) { return $q['y'] + $q['length']; }, $low))) === 1, 'верх нижніх листів — на одній лінії стику');
ok(!array_filter($low, function ($q) { return $q['y'] > ($q['x'] < 3000 ? 3000 - max(0, $q['x']) : 0) - 50; }), 'низ кожного листа не вище карниза (з урахуванням К)');

echo "Classic-Roof 350/15: таблиця виробника (стандарт = 350·n + 130, недопустимі std+221…std+349)\n";
$crR = []; for ($i = 1; $i <= 21; $i++) { $sd = 130 + 350 * $i; $crR[] = [$sd + 221, $sd + 349]; }   // 701–829, 1051–1179… як у .kpr
$crM = ['type' => 'tile', 'name' => 'CR', 'full_width' => 1200, 'useful_width' => 1110, 'length_overlap' => 130, 'wave_step' => 350,
        'min_length' => 480, 'max_length' => 7829, 'max_std_length' => 6000, 'round_step' => 10, 'stamp_gap' => 0, 'forbidden_lengths' => $crR];
$crE = new E($crM, ['polygon_points' => [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], 'holes' => []]);
eq([$crE->fit(700), $crE->fit(701), $crE->fit(829), $crE->fit(830), $crE->fit(3979)], [700, 830, 830, 830, 3980],
   'межі діапазону 701–829 недопустимі: 701 → 830, 700 і 830 — допустимо');
$crBad = function ($l) use ($crR) { foreach ($crR as $q) if ($l >= $q[0] && $l <= $q[1]) return true; return false; };
foreach (['трикутник' => [[0, 0], [10000, 0], [5000, 9000]], 'ендова' => [[0, 3000], [3000, 0], [9000, 0], [9000, 9000], [0, 9000]]] as $nm => $pp) {
    $rr = (new E($crM, ['polygon_points' => $pp, 'holes' => [], 'eave_overhang' => 50, 'ridge_gap' => 50, 'laying_direction' => 'right_left']))->calculate();
    $cols = []; foreach ($rr['placements'] as $q) $cols[$q['col_index']][] = $q;
    $bad = [];
    foreach ($cols as $cq) {
        usort($cq, function ($a, $b) { return $a['y'] <=> $b['y']; });
        foreach ($cq as $i => $q) {
            if ($crBad($q['length'])) $bad[] = 'недопустима ' . $q['length'];
            if ($i < count($cq) - 1 && ($q['length'] - 130) % 350 !== 0) $bad[] = 'нижній не стандартний ' . $q['length'];
        }
    }
    ok(!$bad, "$nm: нижні листи стандартні, недопустимих довжин немає" . ($bad ? ' — ' . implode(', ', $bad) : ''));
}

echo "Good Roof: 4 профілі з каталогу (стандарт = 350·n + база з таблиці)\n";
foreach (array_combine([130, 106, 100, 150], require __DIR__ . '/../src/core/catalog_data/goodroof.php') as $gBase => $gm) {
    $gM = array_merge($gm, ['type' => 'tile', 'wave_step' => 350, 'round_step' => 10, 'stamp_gap' => 0]);
    $gBad = function ($l) use ($gm) { foreach ($gm['forbidden_lengths'] as $q) if ($l >= $q[0] && $l <= $q[1]) return true; return $l < $gm['min_length'] || $l > $gm['max_length']; };
    $bad = []; $base = null;
    foreach ([[[0, 0], [10000, 0], [5000, 9000]], [[0, 3000], [3000, 0], [9000, 0], [9000, 9000], [0, 9000]], [[0, 0], [6000, 0], [6000, 4321], [0, 4321]]] as $pp) {
        $rr = (new E($gM, ['polygon_points' => $pp, 'holes' => [], 'eave_overhang' => 50, 'ridge_gap' => 50, 'laying_direction' => 'right_left']))->calculate();
        $base = $rr['std_base_mm'];
        $cols = []; foreach ($rr['placements'] as $q) $cols[$q['col_index']][] = $q;
        foreach ($cols as $cq) {
            usort($cq, function ($a, $b) { return $a['y'] <=> $b['y']; });
            foreach ($cq as $i => $q) {
                if ($gBad($q['length'])) $bad[] = 'недопустима ' . $q['length'];
                if ($i < count($cq) - 1 && ($q['length'] - $gBase) % 350 !== 0) $bad[] = 'нижній не стандартний ' . $q['length'];
            }
        }
    }
    ok($base === $gBase && !$bad, $gm['name'] . ": база стандарту $gBase, нижні стандартні, недопустимих немає" . ($bad ? ' — ' . implode(', ', array_unique($bad)) : '') . ($base !== $gBase ? " (база $base)" : ''));
}

echo "Тайл: Класика/Ретро і Преміум/Елегант/Престиж/Модерн (таблиці заводу)\n";
[$tA, $tB] = require __DIR__ . '/../src/core/catalog_data/tile.php';
$tE = function ($t) { return new E(['type' => 'tile', 'name' => 'T', 'full_width' => 1180, 'useful_width' => 1100, 'length_overlap' => 150, 'wave_step' => 350,
    'round_step' => 10, 'stamp_gap' => 0, 'min_length' => $t['min_length'], 'max_length' => $t['max_length'], 'forbidden_lengths' => $t['forbidden_lengths']],
    ['polygon_points' => [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], 'holes' => []]); };
eq([$tE($tA)->fit(720), $tE($tA)->fit(725), $tE($tA)->fit(840), $tE($tA)->fit(4570), $tE($tA)->fit(4575)], [720, 850, 850, 4570, 4700], 'Класика: 720 так, 730–840 → 850, 4575 → 4700');
eq([$tE($tB)->fit(700), $tE($tB)->fit(705), $tE($tB)->fit(760), $tE($tB)->fit(4900), $tE($tB)->fit(4905)], [700, 770, 770, 4900, 4970], 'Преміум: 700 так, 710–760 → 770, 4905 → 4970');
$tr = $tE($tB); $rr = (new E(['type' => 'tile', 'name' => 'T', 'full_width' => 1180, 'useful_width' => 1100, 'length_overlap' => 150, 'wave_step' => 350,
    'round_step' => 10, 'stamp_gap' => 0, 'min_length' => 420, 'max_length' => 6650, 'forbidden_lengths' => $tB['forbidden_lengths']],
    ['polygon_points' => [[0, 0], [3000, 0], [3000, 9000], [0, 9000]], 'holes' => [], 'eave_overhang' => 50, 'ridge_gap' => 0]))->calculate();
$low = array_filter($rr['placements'], function ($q) { return $q['row_index'] === 0; });
ok($rr['std_base_mm'] === 70 && !array_filter($low, function ($q) { return ($q['length'] - 70) % 350 !== 0; }), 'Преміум: нижній лист завершений (350·n + 70): ' . implode(', ', array_unique(array_column($low, 'length'))));

echo "Фальц: розбіжка стиків у шаховому порядку\n";
$fz = ['type' => 'falts', 'name' => 'Клік', 'full_width' => 550, 'useful_width' => 515, 'length_overlap' => 200, 'min_length' => 500, 'max_length' => 6000, 'round_step' => 10];
$fzr = function ($st) use ($fz) {
    $r = (new E($fz, ['polygon_points' => [[0, 0], [3000, 0], [3000, 9000], [0, 9000]], 'holes' => [], 'eave_overhang' => 0, 'ridge_gap' => 0, 'stagger_mm' => $st]))->calculate();
    $j = []; foreach ($r['placements'] as $p) if ($p['row_index'] === 0) $j[$p['col_index']] = $p['y'] + $p['length'];
    ksort($j); return array_values($j);
};
eq(array_unique($fzr(0)), [6000], 'без розбіжки — усі стики на одній лінії');
eq(array_slice($fzr(400), 0, 4), [6000, 5600, 6000, 5600], 'розбіжка 400 мм — стики сусідніх картин чергуються');

$ml = function ($mn) use ($fz) {
    $r = (new E($fz, ['polygon_points' => [[0, 0], [2000, 0], [2000, 6300], [0, 6300]], 'holes' => [], 'eave_overhang' => 0, 'ridge_gap' => 0, 'min_len_mm' => $mn]))->calculate();
    return min(array_column($r['placements'], 'length'));
};
ok($ml(0) >= 500 && $ml(1200) >= 1200, 'фальц: мінімальна довжина листа з проекту (' . $ml(0) . ' → ' . $ml(1200) . ')');

echo "Немає допустимого рішення\n";
$tight = $calc([], ['max_length' => 440, 'min_length' => 400]);   // допустимі лише 400…440 (r 50…90)
ok(isset($tight['tech_ok']), 'розрахунок не падає');

echo "\n" . ($fail ? "ПРОВАЛЕНО: $fail з $n\n" : "Усі тести пройдено: $n\n");
exit($fail ? 1 : 0);
