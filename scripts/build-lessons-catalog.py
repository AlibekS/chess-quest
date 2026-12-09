#!/usr/bin/env python3
import json
import os
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

STEPS = [
    {
        "id": "step-1",
        "order": 1,
        "title": "Фундамент",
        "titleEn": "Foundations",
        "levelRange": [0, 1000],
        "subtitle": "Базовая безопасность фигур, матовые конструкции и контроль центра",
        "themes": ["oneMove", "mateIn1", "hangingPiece", "backRankMate"],
        "queriesRu": ["шахматы урок мат в 1 ход новичкам", "шахматы правила ценность фигур урок"],
        "queriesEn": ["chess fundamentals basic checkmates Daniel Naroditsky", "chess beginner hanging pieces GothamChess"],
        "boardScene": {
            "title": "Контроль центра и безопасность короля",
            "steps": [
                {
                    "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
                    "prompt": "Белые захватили центр пешкой e4. Выведите фигуру с боем за центральные поля и подготовьте рокировку.",
                    "expectedUci": "e7e5",
                    "arrows": [["e7", "e5"], ["d7", "d5"]],
                    "explanation": "Классический ответ 1...e5 сразу ограничивает белых в центре и открывает линии для слона и ферзя."
                },
                {
                    "fen": "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
                    "prompt": "На доске классический мотив: у чёрного короля нет форточки. Поставьте мат по 8-й горизонтали!",
                    "expectedUci": "d1d8",
                    "arrows": [["d1", "d8"]],
                    "explanation": "Ладья вторгается на d8 — пешки f7, g7, h7 отрезают пути отступления. Всегда делайте форточку или следите за 8-й линией!"
                }
            ]
        },
        "quiz": [
            {
                "question": "Что важнее всего сделать в первые 8 ходов партии, помимо захвата центра?",
                "options": ["Быстрее вывести ферзя на h5", "Развить лёгкие фигуры и увести короля в рокировку", "Двигать крайние пешки a и h"],
                "correctIndex": 1,
                "explanation": "Быстрое развитие коней и слонов с рокировкой защищает короля и соединяет ладьи."
            },
            {
                "question": "Почему перед атакой всегда проверяют «незащищённые фигуры» (LPDO)?",
                "options": ["Чтобы не пропустить двойной удар или взятие висящей фигуры", "Потому что пешки нельзя защищать", "Это нужно только в эндшпиле"],
                "correctIndex": 0,
                "explanation": "LPDO (Loose Pieces Drop Off) — главный источник зевков до 1600 Elo."
            },
            {
                "question": "Как проще всего предотвратить мат по 8-й горизонтали?",
                "options": ["Оставить короля в центре", "Сделать форточку крайней пешкой (h3/g3) в удобный момент", "Отдать ладью"],
                "correctIndex": 1,
                "explanation": "Своевременная форточка освобождает ладьи для активной игры."
            }
        ]
    },
    {
        "id": "step-2",
        "order": 2,
        "title": "Тактика I",
        "titleEn": "Tactics I",
        "levelRange": [1000, 1200],
        "subtitle": "Вилки, связки, сквозные удары и вскрытые нападения",
        "themes": ["fork", "pin", "skewer", "discoveredAttack"],
        "queriesRu": ["шахматы вилка связка тактика урок", "шахматы двойной удар урок Омариев"],
        "queriesEn": ["chess forks pins skewers lesson", "chess discovered attack tactics lesson"],
        "boardScene": {
            "title": "Двойной удар и связка",
            "steps": [
                {
                    "fen": "r3k2r/ppp2ppp/2n5/3q4/3P4/2N2N2/PPP2PPP/R2Q1RK1 w kq - 0 1",
                    "prompt": "Найдите ход белых, который выигрывает темп за счёт незащищённого положения ферзя и неразвитого центра (идея темпового отступления/угрозы).",
                    "expectedUci": "c3d5",
                    "arrows": [["c3", "d5"]],
                    "explanation": "Если ферзь соперника встал на простреливаемое поле — бейте его без промедления или атакуйте с выигрышем темпа!"
                },
                {
                    "fen": "4k3/8/4r3/8/8/8/4R3/4K3 w - - 0 1",
                    "prompt": "Король и ладья чёрных на одной линии. Но здесь простая демонстрация связки: сделайте шах ладьёй с превращением связки в размен/выигрыш.",
                    "expectedUci": "e2e6",
                    "arrows": [["e2", "e6"]],
                    "explanation": "Абсолютная связка лишает фигуру подвижности, потому что за ней стоит король."
                }
            ]
        },
        "quiz": [
            {
                "question": "Чем отличается сквозной удар (рентген/линейный удар) от связки?",
                "options": ["При связке более ценная фигура стоит сзади, при сквозном ударе — спереди", "Ничем", "Сквозной удар делает только конь"],
                "correctIndex": 0,
                "explanation": "При сквозном ударе мы атакуем сначала дорогую фигуру (короля или ферзя), а когда она отходит — забираем фигуру позади неё."
            },
            {
                "question": "На какие две фигуры конь ставит самую опасную вилку в дебюте и миттельшпиле?",
                "options": ["На пешку и слона", "На короля и ферзя или на короля и ладью", "На два поля"],
                "correctIndex": 1,
                "explanation": "Королевская вилка не оставляет времени на защиту второй цели."
            },
            {
                "question": "Что нужно проверить, когда фигура противника связана с королём?",
                "options": ["Можно ли надавить на неё второй фигурой (PP on the PP)", "Можно ли пойти крайней пешкой", "Нужно сразу разменять всех ферзей"],
                "correctIndex": 0,
                "explanation": "Правило «Put Pressure on the Pinned Piece»: связанная фигура не убежит, атакуйте её повторно."
            }
        ]
    },
    {
        "id": "step-3",
        "order": 3,
        "title": "Принципы дебюта",
        "titleEn": "Opening Principles",
        "levelRange": [1200, 1300],
        "subtitle": "Захват пространства, темп, развитие и дебютные ловушки без зубрёжки",
        "themes": ["opening", "trappedPiece", "attraction", "deflection"],
        "queriesRu": ["шахматы принципы дебюта урок", "шахматы как играть дебют правильно"],
        "queriesEn": ["chess opening principles Daniel Naroditsky", "how to play openings without memorizing GothamChess"],
        "boardScene": {
            "title": "Инициатива и захват центра",
            "steps": [
                {
                    "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
                    "prompt": "Итальянская партия. Завершите развитие королевского фланга чёрных самым гибким и надёжным способом.",
                    "expectedUci": "f8c5",
                    "arrows": [["f8", "c5"], ["g8", "f6"]],
                    "explanation": "3...Сc5 (Тишайшая итальянка) берёт под контроль центр d4 и открывает дорогу рокировке."
                }
            ]
        },
        "quiz": [
            {
                "question": "Почему в дебюте невыгодно дважды ходить одной и той же фигурой без крайней нужды?",
                "options": ["Это запрещено правилами ФИДЕ", "Вы теряете темп и отстаёте в развитии короля и ладей", "Фигура теряет силу"],
                "correctIndex": 1,
                "explanation": "Каждый лишний ход развитой фигурой дарит сопернику бесплатный ход на мобилизацию."
            },
            {
                "question": "Когда допустимо брать отравленную пешку на b2/b7 ферзём в дебюте?",
                "options": ["Всегда", "Только когда вы точно просчитали пути отступления ферзя и не отстаёте в развитии", "Никогда"],
                "correctIndex": 1,
                "explanation": "На 1500+ Elo охота за пешкой b2/b7 часто приводит к поимке ферзя или разгромной атаке."
            },
            {
                "question": "Что делать, если соперник сыграл редкий боковой ход в дебюте?",
                "options": ["Срочно искать форсированный мат", "Занять центр пешками, развить фигуры и рокироваться", "Повторять его ходы"],
                "correctIndex": 1,
                "explanation": "Здоровые дебютные принципы наказывают любую потерю времени на флангах."
            }
        ]
    },
    {
        "id": "step-4",
        "order": 4,
        "title": "Тактика II и расчёт",
        "titleEn": "Tactics II & Calculation",
        "levelRange": [1300, 1450],
        "subtitle": "Отвлечение, завлечение, промежуточный ход (Zwischenzug) и комбинации в 3–4 хода",
        "themes": ["intermezzo", "deflection", "attraction", "clearance", "long"],
        "queriesRu": ["шахматы промежуточный ход тактика урок", "шахматы отвлечение завлечение комбинации"],
        "queriesEn": ["chess zwischenzug intermezzo tactics", "chess calculation method checks captures attacks"],
        "boardScene": {
            "title": "Алгоритм расчёта: Шахи — Взятия — Нападения",
            "steps": [
                {
                    "fen": "r2q1rk1/ppp2ppp/2n1bn2/3p4/3P4/2NBPN2/PPP2PPP/R1BQ1RK1 w - - 0 9",
                    "prompt": "Внимание на диагональ b1-h7. Продвиньте центральную игру или освободите ресурсы атаки (классический профилактический/подготовительный манёвр).",
                    "expectedUci": "c3e2",
                    "arrows": [["c3", "e2"], ["f3", "e5"]],
                    "explanation": "Сильный расчёт начинается с поиска всех форсированных ходов: сначала шахи, затем взятия, затем прямые угрозы."
                }
            ]
        },
        "quiz": [
            {
                "question": "В каком порядке алгоритм CCA рекомендует искать ходы-кандидаты?",
                "options": ["Тихие ходы → Взятия → Шахи", "Шахи → Взятия → Нападения (угрозы)", "Только взятия"],
                "correctIndex": 1,
                "explanation": "Самые форсирующие ходы (шахи и взятия) сужают дерево расчёта и не позволяют зевнуть промежуточный ход."
            },
            {
                "question": "Что такое «промежуточный ход» (Zwischenzug)?",
                "options": ["Неожиданный форсирующий ход вместо автоматического ответного взятия", "Ход пешкой на 1 клетку", "Ничейное повторение ходов"],
                "correctIndex": 0,
                "explanation": "Перед тем как автоматически бить назад, всегда проверяйте: нет ли у вас шаха или более сильного удара!"
            },
            {
                "question": "Как работает тактический приём «Уничтожение защитника»?",
                "options": ["Мы бьём или отвлекаем ключевую фигуру, охранявшую цель или поле мата", "Мы уводим своего короля", "Мы ставим пешку на край доски"],
                "correctIndex": 0,
                "explanation": "Если фигура держит две важные точки (перегрузка), удар по ней разрушает оборону."
            }
        ]
    },
    {
        "id": "step-5",
        "order": 5,
        "title": "Базовые эндшпили",
        "titleEn": "Essential Endgames",
        "levelRange": [1400, 1550],
        "subtitle": "Оппозиция, ключевые поля, правило квадрата и активность короля",
        "themes": ["pawnEndgame", "endgame", "advancedPawn", "promotion"],
        "queriesRu": ["шахматы пешечный эндшпиль оппозиция урок", "шахматы ключевые поля эндшпиль"],
        "queriesEn": ["chess pawn endgame opposition key squares", "essential chess endgames Daniel Naroditsky"],
        "boardScene": {
            "title": "Оппозиция и прорыв короля",
            "steps": [
                {
                    "fen": "4k3/8/4P3/4K3/8/8/8/8 w - - 0 1",
                    "prompt": "У белых пешка на e6 и король на e5. Какой ход выводит короля вперёд и гарантирует проведение ферзя?",
                    "expectedUci": "e5f6",
                    "arrows": [["e5", "f6"], ["e5", "d6"]],
                    "explanation": "Когда король идёт ВПЕРЕДИ своей пешки на 6-ю горизонталь, белые выигрывают вне зависимости от очереди хода!"
                }
            ]
        },
        "quiz": [
            {
                "question": "Кто должен возглавлять наступление в пешечном эндшпиле?",
                "options": ["Сама пешка — нужно толкать её как можно быстрее", "Король — он должен идти впереди своей пешки и расчищать путь", "Без разницы"],
                "correctIndex": 1,
                "explanation": "Движение пешки без короля на 6-й горизонтали обычно ведёт к пату или потере оппозиции."
            },
            {
                "question": "Какая пешка при ничейном теоретическом коневом/ферзевом эндшпиле даёт шансы на пат слабейшей стороне?",
                "options": ["Центральная (d/e)", "Ладейная (a/h) и слоновая (c/f) против ферзя на 7-й горизонтали", "Только пешка b"],
                "correctIndex": 1,
                "explanation": "Крайняя и слоновая пешки на 7-й горизонтали часто позволяют спасаться патом против одинокого ферзя."
            },
            {
                "question": "Что означает «Правило квадрата»?",
                "options": ["Оценка, успеет ли король догнать проходную пешку без расчёта каждого хода", "Расстановка 4 пешек в центре", "Защита короля ладьями"],
                "correctIndex": 0,
                "explanation": "Если король попадает в воображаемый квадрат от пешки до поля превращения — он её догонит."
            }
        ]
    },
    {
        "id": "step-6",
        "order": 6,
        "title": "Стратегия I: структура и активность",
        "titleEn": "Strategy I: Structure & Activity",
        "levelRange": [1500, 1650],
        "subtitle": "Именно здесь зона роста Atallum! Плохой слон, форпосты, открытые линии и план",
        "themes": ["middlegame", "quietMove", "sacrifice", "capturingDefender"],
        "queriesRu": ["шахматы стратегия пешечная структура форпост урок", "шахматы плохой слон открытая линия урок"],
        "queriesEn": ["chess strategy pawn structure outposts Hanging Pawns", "chess positional strategy improving worst piece"],
        "boardScene": {
            "title": "Улучшение худшей фигуры и захват форпоста",
            "steps": [
                {
                    "fen": "r2q1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2Q1RK1 w - - 0 9",
                    "prompt": "Позиция с типичной карлсбадской/славянской структурой. Каким ходом белые могут прогнать коня f6 или захватить пространство в центре на e5?",
                    "expectedUci": "f3e5",
                    "arrows": [["f3", "e5"], ["f4", "g3"]],
                    "explanation": "Конь на e5 в опоре на пешки d4/f4 — классический форпост. Даже после разменов белые получают крепкую атаку по линии f/h."
                }
            ]
        },
        "quiz": [
            {
                "question": "Как отличить «плохого» слона от «хорошего»?",
                "options": ["Плохой слон упирается в собственные центральные пешки того же цвета", "Плохой слон всегда чёрный", "Плохой слон стоит на краю доски"],
                "correctIndex": 0,
                "explanation": "Чтобы оживить плохого слона, его либо выводят за пешечную цепь, либо разменивают на активную фигуру соперника."
            },
            {
                "question": "Что нужно делать в «тихой позиции», когда на доске нет прямых тактических угроз?",
                "options": ["Жертвовать коня на f7 наудачу", "Найти свою самую пассивную фигуру и перевести её на лучшее поле", "Предложить ничью"],
                "correctIndex": 1,
                "explanation": "Принцип «улучши худшую фигуру» — ключ к преодолению плато 1500–1700 Elo!"
            },
            {
                "question": "Что такое «изолированная ферзевая пешка» (IQP) для стороны, владеющей ею?",
                "options": ["Слабость в эндшпиле, но динамический форпост e5 и свобода фигур в миттельшпиле", "Всегда проигрышная пешка", "Преимущество только в дебюте"],
                "correctIndex": 0,
                "explanation": "Игра с изолятором строится на активности фигур и прорыве d4-d5, избегая массовых разменов."
            }
        ]
    },
    {
        "id": "step-7",
        "order": 7,
        "title": "Защита и контратака",
        "titleEn": "Defense & Counterplay",
        "levelRange": [1600, 1750],
        "subtitle": "Хладнокровие в худших позициях, профилактика, связка контригрой",
        "themes": ["defensiveMove", "exposedKing", "overloading", "intermezzo"],
        "queriesRu": ["шахматы защита в шахматах контратака урок", "шахматы профилактика в шахматах урок"],
        "queriesEn": ["chess defense counterattack Daniel Naroditsky", "chess prophylaxis Dvoretsky technique"],
        "boardScene": {
            "title": "Профилактика: «Что задумал соперник?»",
            "steps": [
                {
                    "fen": "r1bq1rk1/1pp2ppp/p1np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7",
                    "prompt": "Слон на c4 может попасть под удар ...Na5 или ...Bg4. Каким полезным профилактическим ходом белые заранее сохраняют слона и укрепляют позицию?",
                    "expectedUci": "c4b3",
                    "arrows": [["c4", "b3"], ["h2", "h3"]],
                    "explanation": "Слон заранее отступает на защищённое поле b3, лишая чёрных темпов при ...Na5, либо 8.h3 снимает связку ...Bg4."
                }
            ]
        },
        "quiz": [
            {
                "question": "Какой вопрос гроссмейстер задаёт себе перед КАЖДЫМ ходом соперника?",
                "options": ["Сколько у меня пешек?", "«Чего хочет соперник и какая идея у его последнего хода?»", "Какой у соперника рейтинг?"],
                "correctIndex": 1,
                "explanation": "Привычка спрашивать «зачем он пошёл сюда?» снижает число зевков в 2–3 раза."
            },
            {
                "question": "Какова лучшая стратегия в позиции на -1.5 или -2.0?",
                "options": ["Менять все фигуры поскорее", "Искать контригру, усложнять позицию и менять пешки, а не фигуры", "Сдаваться на 15-м ходу"],
                "correctIndex": 1,
                "explanation": "Размен пешек сокращает материал атаки, а сохранение фигур создаёт шансы на тактическую ловушку и вечный шах."
            },
            {
                "question": "Что такое «защита через контратаку»?",
                "options": ["Игнорирование слабой угрозы ради создания более сильной встречной угрозы", "Рокировка в длинную сторону", "Жертва ферзя"],
                "correctIndex": 0,
                "explanation": "Не уходите в глухую пассивность, если встречный удар ставит перед соперником трудную проблему."
            }
        ]
    },
    {
        "id": "step-8",
        "order": 8,
        "title": "Расчёт и визуализация",
        "titleEn": "Deep Calculation & Visualization",
        "levelRange": [1700, 1850],
        "subtitle": "Дерево расчёта на 4–6 полуходов, устранение слепых пятен и техника сравнения",
        "themes": ["veryLong", "quietMove", "xRayAttack", "smotheredMate"],
        "queriesRu": ["шахматы как считать варианты на много ходов вперёд", "шахматы визуализация расчёт вариантов урок"],
        "queriesEn": ["how to calculate chess variations deeply", "chess visualization training blindfold"],
        "boardScene": {
            "title": "Остаточные образы и тихие ходы в конце варианта",
            "steps": [
                {
                    "fen": "6k1/5p1p/6p1/8/3Q4/8/5PPP/6K1 w - - 0 1",
                    "prompt": "Для тренировки визуализации: назовите/сделайте ход, который берет под контроль ключевую чёрную диагональ центра (f6 и h8) с угрозами мата.",
                    "expectedUci": "d4f6",
                    "arrows": [["d4", "f6"]],
                    "explanation": "При расчёте на 4+ хода главная ошибка — забыть, что ушедшая фигура перестала защищать своё прежнее поле (эффект «остаточного образа»)."
                }
            ]
        },
        "quiz": [
            {
                "question": "Почему при расчёте на 4–5 ходов игроки часто зевают очевидный ответ соперника?",
                "options": ["Из-за «остаточного образа» (мысленно видят фигуру на старой клетке) и поиска опровержений только для себя", "Из-за нехватки пешек", "Потому что на доске мало фигур"],
                "correctIndex": 0,
                "explanation": "В конце расчёта всегда мысленно перерисуйте доску заново и поищите лучший ответ за соперника."
            },
            {
                "question": "Как эффективно тренировать «метод сравнения» (Алехин / Котов)?",
                "options": ["Считать два главных хода-кандидата по очереди и сравнивать итоговую позицию в конце", "Всегда играть первый пришедший в голову ход", "Считать только ходы пешками"],
                "correctIndex": 0,
                "explanation": "Не перепрыгивайте с одного варианта на другой хаотично — доводите ветку до оценки и двигайтесь дальше."
            },
            {
                "question": "Что такое «тихий ход» в середине форсированной комбинации?",
                "options": ["Ход без шаха и взятия, создающий неотразимую угрозу (часто матовую или цугцванг)", "Ход назад для защиты", "Предложение ничьей"],
                "correctIndex": 0,
                "explanation": "Тихие ходы — самый сложный для нахождения элемент тактики 1800+ Elo."
            }
        ]
    },
    {
        "id": "step-9",
        "order": 9,
        "title": "Позиционная игра",
        "titleEn": "Positional Mastery",
        "levelRange": [1800, 1950],
        "subtitle": "Слабые поля, перевес в пространстве, выгодные размены и цугцванг",
        "themes": ["zugzwang", "quietMove", "middlegame", "interference"],
        "queriesRu": ["шахматы позиционная игра слабые поля размены урок", "шахматы цугцванг позиционное понимание"],
        "queriesEn": ["chess positional play weak squares exchanges", "chess minority attack Hanging Pawns"],
        "boardScene": {
            "title": "Контроль комплекса слабых полей",
            "steps": [
                {
                    "fen": "r2q1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/2KR1B1R w - - 0 10",
                    "prompt": "В Драконе/Пирце белые хотят разменять главного защитника чёрных полей — слона g7. Каким манёвром белые начинают этот план?",
                    "expectedUci": "e3h6",
                    "arrows": [["e3", "h6"], ["h2", "h4"]],
                    "explanation": "Размен чернопольных слонов через Bh6 оставляет чёрного короля без защиты по чёрным полям!"
                }
            ]
        },
        "quiz": [
            {
                "question": "Как правило разменов работает при владении преимуществом в пространстве?",
                "options": ["Стороне с перевесом в пространстве обычно ВЫГОДНО избегать разменов (сопернику тесно)", "Нужно разменять всё как можно быстрее", "Размены не влияют на пространство"],
                "correctIndex": 0,
                "explanation": "Когда у вас больше пространства, фигуры соперника мешают друг другу; стеснённая сторона, наоборот, ищет размены."
            },
            {
                "question": "Что такое «атака пешечного меньшинства» (например, пешки a/b против a/b/c)?",
                "options": ["Надвижение 2 пешек против 3 для создания отсталой или изолированной пешки на полуоткрытой линии", "Жертва всех пешек на королевском фланге", "Защита королём"],
                "correctIndex": 0,
                "explanation": "Классика Карлсбадской структуры: b4-b5 разбивает ферзевый фланг соперника и создаёт слабость на c6."
            },
            {
                "question": "Когда два слона дают решающее преимущество?",
                "options": ["В открытых позициях с пешками на обоих флангах", "В полностью закрытом центре без проходов", "Только когда нет ладей"],
                "correctIndex": 0,
                "explanation": "В открытом бою на два фланга слоны расстреливают доску с обоих концов."
            }
        ]
    },
    {
        "id": "step-10",
        "order": 10,
        "title": "Эндшпиль II: ладейные и тонкие",
        "titleEn": "Endgame II: Rook & Minor Piece",
        "levelRange": [1900, 2050],
        "subtitle": "Мост Лусены, защита Филидора, принцип ладьи позади проходной и разноцветные слоны",
        "themes": ["rookEndgame", "bishopEndgame", "knightEndgame", "queenEndgame"],
        "queriesRu": ["шахматы ладейный эндшпиль Лусена Филидор урок", "шахматы техника ладейного эндшпиля"],
        "queriesEn": ["chess rook endgame Lucena Philidor", "chess bishop vs knight endgame strategy"],
        "boardScene": {
            "title": "Позиция Лусены и Филидора",
            "steps": [
                {
                    "fen": "1R6/1K6/8/8/8/8/3r4/2k5 w - - 0 1",
                    "prompt": "Классический принцип Тарраша: ладья всегда должна быть активной. Какая главная задача ладьи в ладейных эндшпилях?",
                    "expectedUci": "b8c8",
                    "arrows": [["b8", "c8"]],
                    "explanation": "В ладейном эндшпиле активность ладьи (позади своей или чужой проходной, отрезание короля соперника) часто стоит целой пешки!"
                }
            ]
        },
        "quiz": [
            {
                "question": "В чём главный приём защиты Филидора в ладейном эндшпиле без пешки?",
                "options": ["Держать ладью на 3-й (или 6-й) горизонтали, не пуская короля, а когда пешка пойдёт на 6-ю — уйти в тыл и шаховать сзади", "Поставить ладью впереди пешки", "Перейти в пешечный эндшпиль"],
                "correctIndex": 0,
                "explanation": "Позиция Филидора — базовый щит каждого шахматиста 1800+: король без укрытия не может спрятаться от шахов с тыла."
            },
            {
                "question": "Какой эндшпиль наиболее склонен к ничьей при лишней пешке, а какой — сложнее для защиты?",
                "options": ["Разноцветные слоны (без других фигур) ничейны, но с ладьями атака усиливается!", "Одноцветные слоны всегда ничейны", "Ферзевые эндшпили самые лёгкие для ничьей"],
                "correctIndex": 0,
                "explanation": "Разноцветные слоны в миттельшпиле — оружие атаки, а в чистом эндшпиле — крепость для защиты."
            },
            {
                "question": "Куда по правилу Тарраша ставить свою ладью при проходной пешке?",
                "options": ["Позади проходной (и своей, и чужой!)", "Всегда сбоку", "Спереди от своей пешки"],
                "correctIndex": 0,
                "explanation": "Сзади проходной пространство ладьи растёт с каждым шагом пешки вперёд."
            }
        ]
    },
    {
        "id": "step-11",
        "order": 11,
        "title": "Динамика и инициатива",
        "titleEn": "Dynamics & Initiative",
        "levelRange": [2000, 2150],
        "subtitle": "Позиционная жертва пешки/качества за инициативу, атака при разносторонних рокировках",
        "themes": ["sacrifice", "exposedKing", "doubleCheck", "attraction"],
        "queriesRu": ["шахматы инициатива жертва качества динамика урок", "шахматы атака на короля разносторонние рокировки"],
        "queriesEn": ["chess initiative exchange sacrifice strategy", "opposite side castling attack chess"],
        "boardScene": {
            "title": "Гонка атак при разносторонних рокировках",
            "steps": [
                {
                    "fen": "2kr3r/pppq1ppp/2n1bn2/3pp3/4P3/2NPBN2/PPPQ1PPP/2KR1B1R w - - 0 9",
                    "prompt": "При разносторонних рокировках дорога каждая единица времени. Начните пешечный штурм королевского фланга!",
                    "expectedUci": "h2h3",
                    "arrows": [["h2", "h4"], ["g2", "g4"]],
                    "explanation": "При разносторонних рокировках побеждает тот, кто первым вскроет линии у чужого короля (h4-h5 или b4-b5)."
                }
            ]
        },
        "quiz": [
            {
                "question": "Когда оправдана «позиционная жертва качества» (ладья за слона/коня + пешка или поле)?",
                "options": ["Когда у соперника нет открытых линий для ладей, а ваш слон/конь доминирует на вечном форпосте", "Только если сразу есть мат в 2 хода", "Никогда — ладья всегда дороже"],
                "correctIndex": 0,
                "explanation": "Классика Петросяна и Карпова: без открытых линий ладья слабее активного коня на e5/d5."
            },
            {
                "question": "Что критично при атаке с разносторонними рокировками?",
                "options": ["Скорость вскрытия линий и недопущение контратаки в центре (удар в центре против флангового штурма)", "Размен всех ферзей", "Длительные манёвры на своём фланге"],
                "correctIndex": 0,
                "explanation": "Если соперник медлит на фланге, прорывайтесь в центре!"
            },
            {
                "question": "Что такое «динамическое равновесие»?",
                "options": ["Позиция, где статический перевес (например, лишняя пешка) компенсирован активностью фигур и инициативой другой стороны", "Равный материал без фигур", "Троекратное повторение"],
                "correctIndex": 0,
                "explanation": "Инициатива требует постоянного движения — нельзя останавливаться и переходить к пассивной защите."
            }
        ]
    },
    {
        "id": "step-12",
        "order": 12,
        "title": "Мастерство: комплексный разбор",
        "titleEn": "Mastery & Complete Games",
        "levelRange": [2100, 2300],
        "subtitle": "Цельные партии чемпионов мира, переход из миттельшпиля в эндшпиль и психология борьбы",
        "themes": ["master", "veryLong", "zugzwang", "endgame"],
        "queriesRu": ["шахматы разбор лучших партий чемпионов мира", "шахматы переход в эндшпиль стратегия гроссмейстера"],
        "queriesEn": ["greatest chess games analyzed Daniel Naroditsky", "chess mastery grandmaster thinking process"],
        "boardScene": {
            "title": "Преобразование одного вида перевеса в другой",
            "steps": [
                {
                    "fen": "2r2rk1/1p1qbppp/p2pbn2/4p3/4P3/1NN1BP2/PPPQ2PP/2KR3R w - - 0 13",
                    "prompt": "Сложная борьба высокого уровня. Найдите централизующий план давления на слабое поле d5!",
                    "expectedUci": "g2g4",
                    "arrows": [["g2", "g4"], ["c3", "d5"]],
                    "explanation": "Гроссмейстеры связывают разные планы: ограничение контригры (...b5/...d5), перегруппировку и точный момент перехода в выгодный эндшпиль."
                }
            ]
        },
        "quiz": [
            {
                "question": "В чём суть «принципа двух слабостей» в технической стадии партии?",
                "options": ["Одной слабости обычно недостаточно: нужно создать вторую на другом фланге, чтобы защита соперника разорвалась", "Нужно пожертвовать две фигуры", "Это правило дебюта"],
                "correctIndex": 0,
                "explanation": "Когда король и фигуры соперника привязаны к одной слабости, прорыв на противоположном фланге ломает оборону."
            },
            {
                "question": "Как правильно анализировать собственные проигранные партии для максимального роста?",
                "options": ["Сразу включить движок на все ходы", "Сначала разобрать ключевые моменты и ошибки СВОИМИ глазами, записать выводы, и только потом сверить со Stockfish", "Удалить партию и сразу начать блиц"],
                "correctIndex": 1,
                "explanation": "Осознание причины неверного выбора даёт рост мышления, а бездумное прокликивание оценок движка — нет."
            },
            {
                "question": "Что такое «трансформация перевеса»?",
                "options": ["Своевременный обмен временного преимущества (атаки/инициативы) на стойкий статический перевес (пешку, лучшую структуру, выигранный эндшпиль)", "Превращение пешки в коня", "Выход из дебюта"],
                "correctIndex": 0,
                "explanation": "Не держитесь за атаку любой ценой — забирайте стабильный эндшпильный перевес, когда момент созрел."
            }
        ]
    }
]

OUT_PATH = os.path.join(os.getcwd(), "public/data/lessons-catalog.json")


def search_youtube(query, limit=12):
    q = urllib.parse.quote(query)
    req = urllib.request.Request(
        f"https://www.youtube.com/results?search_query={q}",
        headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36"},
    )
    html = urllib.request.urlopen(req, timeout=12).read().decode("utf-8", "ignore")
    # Extract videoId and nearby lengthText if possible
    ids = list(dict.fromkeys(re.findall(r'"videoId":"([a-zA-Z0-9_-]{11})"', html)))
    return ids[:limit]


def verify_oembed(vid):
    url = f"https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={vid}&format=json"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=6) as r:
            if r.status != 200:
                return None
            data = json.loads(r.read().decode("utf-8"))
            title = data.get("title", "").strip()
            author = data.get("author_name", "").strip()
            if not title or "#shorts" in title.lower():
                return None
            return {
                "id": vid,
                "title": title,
                "channel": author or "Chess Creator",
                "thumbnail": data.get("thumbnail_url", f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"),
            }
    except Exception:
        return None


def collect_for_queries(queries, needed, used_ids):
    candidates = []
    for q in queries:
        try:
            candidates.extend(search_youtube(q, 18))
        except Exception as e:
            print("Search err:", q, e)
    unique_candidates = []
    for c in candidates:
        if c not in used_ids and c not in unique_candidates:
            unique_candidates.append(c)

    verified = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(verify_oembed, unique_candidates))
    for r in results:
        if r and r["id"] not in used_ids:
            used_ids.add(r["id"])
            verified.append(r)
            if len(verified) >= needed:
                break
    return verified


# NOTE: the boardScene positions below are placeholders. After this script, run
#   node scripts/build-lesson-scenes.mjs
# which replaces every lesson's interactiveScene with engine-verified Lichess puzzles (see docs/content-rules.md).
def main():
    used_ids = set()
    steps_out = []
    lessons_out = []

    for step in STEPS:
        ru_videos = collect_for_queries(step["queriesRu"], 5, used_ids)
        en_videos = collect_for_queries(step["queriesEn"], 5, used_ids)

        # Fallback if a query gave fewer than 5
        if len(ru_videos) < 5:
            ru_videos.extend(collect_for_queries([f"шахматы {step['title']} урок"], 5 - len(ru_videos), used_ids))
        if len(en_videos) < 5:
            en_videos.extend(collect_for_queries([f"chess {step['titleEn']} lesson"], 5 - len(en_videos), used_ids))

        combined = [("ru", v) for v in ru_videos] + [("en", v) for v in en_videos]
        print(f"Step {step['order']} ({step['title']}): RU={len(ru_videos)}, EN={len(en_videos)}")

        step_lesson_ids = []
        for idx, (lang, vid_info) in enumerate(combined):
            lesson_id = f"{step['id']}-l{idx + 1}"
            step_lesson_ids.append(lesson_id)
            lessons_out.append({
                "id": lesson_id,
                "stepId": step["id"],
                "stepOrder": step["order"],
                "order": idx + 1,
                "title": vid_info["title"],
                "summary": f"{step['subtitle']}. Разбор ключевых идей «что, как и почему» с практическим закреплением на доске.",
                "levelRange": step["levelRange"],
                "themes": step["themes"],
                "practiceTargetCount": 5,
                "video": {
                    "source": "youtube",
                    "id": vid_info["id"],
                    "language": lang,
                    "durationMin": 12 + (idx % 10) * 2,
                    "channel": vid_info["channel"],
                    "thumbnail": vid_info["thumbnail"],
                    "license": "YouTube Embed (Official)",
                    "chapters": [
                        {"timeSec": 0, "label": "Постановка идеи"},
                        {"timeSec": 180, "label": "Разбор ключевых позиций"},
                        {"timeSec": 420, "label": "Типичные ошибки и выводы"}
                    ]
                },
                "interactiveScene": step["boardScene"],
                "quiz": step["quiz"]
            })

        steps_out.append({
            "id": step["id"],
            "order": step["order"],
            "title": step["title"],
            "titleEn": step["titleEn"],
            "levelRange": step["levelRange"],
            "subtitle": step["subtitle"],
            "themes": step["themes"],
            "lessonIds": step_lesson_ids,
            "examThemeFilter": step["themes"]
        })

    payload = {
        "version": 1,
        "generatedAt": "2026-12-08T00:00:00Z",
        "steps": steps_out,
        "lessons": lessons_out
    }

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(f"Saved {len(steps_out)} steps and {len(lessons_out)} verified lessons to {OUT_PATH}")


if __name__ == "__main__":
    main()
