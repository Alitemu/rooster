"""
The solver's two limits (2.24.0, the planner's choice after one part-timer got 33 nights and 64,5% in a quarter where
only they had entered a part-time day): nobody above 25% of werkdagen x fte, and nobody more nights than the top of
their fair range. Nights that nobody may then do stay empty; the planner accepts that. What was filled in vooraf is
never taken away. controle.controleer_grenzen counts both again in its own way.
"""

from __future__ import annotations

import math

import controle
import main
from test_hulp import aios, dag, dienst, los_op, van, weken
from test_vast import vastzetten


def _kwartaal_met_een_parttimer() -> dict:
    """13 weeks, 19 AIOS at 1,0 fte and one at 0,8: only that one may do the night blocks zo t/m di (rule 5)."""
    inp = weken(13)
    inp['tijdslimiet_seconden'] = 30
    aios(inp, 'p', fte=0.8)
    for i in range(19):
        aios(inp, f'v{i:02d}', fte=1.0)
    return inp


def test_the_only_part_timer_gets_no_more_nights_than_fair_and_the_rest_stays_empty():
    zonder, t_zonder = los_op(_kwartaal_met_een_parttimer())
    nachten_zonder = sum(1 for d in van(t_zonder, 'p') if d.startswith('ND-'))
    assert nachten_zonder > 6, 'without the limits the part-timer takes the night blocks zo t/m di (the audit: 33)'

    uit, t = los_op(_kwartaal_met_een_parttimer(), grenzen=True)
    p = next(a for a in uit.per_aios if a.aios_id == 'p')
    assert p.nachten <= math.ceil(p.doel_nachten), 'no more nights than the top of the fair range'
    for a in uit.per_aios:
        assert a.dienstpercentage is not None and a.dienstpercentage <= 0.25 + 1e-9, a
    # Of the 39 nights zo t/m di the part-timer can do one block: the others stay empty, each told why.
    zo_di = [leeg for leeg in uit.leeg if leeg.dienst_id.startswith('ND-') and leeg.redenen.get('FULLTIME_NACHTBLOK') == 19]
    assert len(zo_di) >= 36
    for leeg in zo_di:
        assert set(leeg.redenen) - {'FULLTIME_NACHTBLOK'} <= {'NACHTEN_EERLIJK', 'PLAFOND'}, leeg
    assert any('NACHTEN_EERLIJK' in leeg.redenen for leeg in zo_di)


def test_nobody_above_25_percent_and_what_is_left_says_so():
    # Four weeks, two AIOS at 1,0 fte: 20 werkdagen each, so at most 5 points each of the 61 in these weeks.
    inp = weken(4)
    aios(inp, 'x', fte=1.0)
    aios(inp, 'y', fte=1.0)
    zonder, _ = los_op(inp)
    assert max(a.punten for a in zonder.per_aios) > 5

    inp = weken(4)
    aios(inp, 'x', fte=1.0)
    aios(inp, 'y', fte=1.0)
    uit, _ = los_op(inp, grenzen=True)
    for a in uit.per_aios:
        assert a.punten <= 5 + 1e-9, a
        assert a.punten >= 4, 'filled up to near the limit: an empty dienst still costs the most'
    assert any(leeg.redenen == {'PLAFOND': 2} for leeg in uit.leeg)


def test_what_was_filled_in_vooraf_stays_even_above_the_limits():
    # x has two night blocks vooraf: 6 points, above 25% of 20 werkdagen (5). They stay, and the solver adds nothing.
    inp = weken(4)
    vast = vastzetten(inp, [dienst('ND', dag(d)) for d in (0, 1, 2, 7, 8, 9)])
    aios(inp, 'x', fte=1.0, vaste_diensten=vast)
    aios(inp, 'y', fte=1.0)
    uit, t = los_op(inp, grenzen=True)
    assert uit.status in ('OPTIMAAL', 'HAALBAAR')
    assert van(t, 'x') == set(), 'x is at the limit with what was filled in vooraf'
    assert next(a for a in uit.per_aios if a.aios_id == 'x').punten == 6
    assert any(leeg.redenen.get('PLAFOND') == 1 for leeg in uit.leeg)


def _model(inp: dict):
    return main.naar_model(main.SolveInput(**inp))


def test_the_check_counts_the_limits_its_own_way():
    # One week, x and y at 1,0 fte: 5 werkdagen (25% is 1,25 points) and 7 nights (3,5 each, so at most 4).
    inp = weken(1)
    aios(inp, 'x', fte=1.0)
    aios(inp, 'y', fte=1.0)
    slots, _, mensen, feestdagen = _model(inp)
    nachten = {dienst('ND', dag(d)): 'x' for d in range(7)}
    assert {(r, a) for r, a, _ in controle.controleer_grenzen(slots, mensen, feestdagen, nachten)} == {('PLAFOND', 'x'), ('NACHTEN_EERLIJK', 'x')}
    een = {dienst('UD', dag(0)): 'y'}
    assert controle.controleer_grenzen(slots, mensen, feestdagen, een) == [], '0,2 points is below 1,25'
    vier = {dienst('ND', dag(d)): 'x' for d in range(4)}
    assert ('NACHTEN_EERLIJK', 'x') not in {(r, a) for r, a, _ in controle.controleer_grenzen(slots, mensen, feestdagen, vier)}

    # A saldo of nights (x had fewer before) moves the fair range up: 3,5 + 3 is 6,5, so 7 nights are fair.
    inp = weken(1)
    aios(inp, 'x', fte=1.0, saldo_nachten=3)
    aios(inp, 'y', fte=1.0)
    slots, _, mensen, feestdagen = _model(inp)
    assert {r for r, _, _ in controle.controleer_grenzen(slots, mensen, feestdagen, nachten)} == {'PLAFOND'}


def test_the_check_leaves_what_was_filled_in_vooraf_alone():
    inp = weken(1)
    vast = vastzetten(inp, [dienst('ND', dag(d)) for d in range(7)])
    aios(inp, 'x', fte=1.0, vaste_diensten=vast)
    aios(inp, 'y', fte=1.0)
    slots, _, mensen, feestdagen = _model(inp)
    assert controle.controleer_grenzen(slots, mensen, feestdagen, {}) == []


def test_the_request_of_the_app_always_has_the_limits():
    # What the app's request goes through (the /solve endpoint calls main.los_op with the request alone).
    inp = weken(4)
    aios(inp, 'x', fte=1.0)
    aios(inp, 'y', fte=1.0)
    uit = main.los_op(main.SolveInput(**inp))
    assert max(a.punten for a in uit.per_aios) <= 5 + 1e-9


def test_the_top_of_the_fair_range_as_the_app_shows_it():
    """lib/aiosEerlijk.ts eerlijkBereik: the share to hundredths, rounded up; never below none or what was vooraf."""
    import model

    assert model.max_nachten(3.68) == 4
    assert model.max_nachten(4.0) == 4
    assert model.max_nachten(4.001) == 4, 'to hundredths first, as the share is stored'
    assert model.max_nachten(4.01) == 5
    assert model.max_nachten(-1.2) == 0, 'a debt from before is a range of none'
    assert model.max_nachten(2.3, vast_nachten=5) == 5
    assert model.plafond_tienden(0.8, 63) == 126
    assert model.plafond_tienden(1.0, 5, vast_tienden=30) == 30
