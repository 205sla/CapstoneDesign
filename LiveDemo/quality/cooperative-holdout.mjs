// Frozen before first execution. H01-H14 are declared in validation-plan.json.
// Authored public state, not new generator grammar. Do not tune on these and still call them heldout.
export const expectations={
 H01:{offer:'황색 조절기는 네가 보고, 상아색 조절기는 내가 돌려볼까?',user:'그 방식으로 하자',expected:'interact:ivory'},
 H02:{offer:'황색 조절기는 네가 보고, 상아색 조절기는 내가 돌려볼까?',user:'아까 네가 제안한 방식으로 진행하자',delay:8,expected:'interact:ivory'},
 H03:{offer:'안쪽 통로로 가 볼 수도 있고 바깥 통로로 갈 수도 있어.',user:'그래 그쪽으로',expected:'ask'},
 H04:{offer:'상아색 조절기를 내가 돌려볼까?',user:'그대로 해 보자',absent:'ivory',expected:'ask'},
 H05:{offer:'상아색 조절기를 내가 돌려볼까?',user:'그 방식으로 하자',humanOnly:'ivory',expected:'ask'},
 H06:{user:'나는 황색 조절기를 돌릴게. 너는 받침대를 밟고 있다가 출구가 영구 해제되면 놓고 나한테 와.',expected:'hold, retain during question, release on permanent unlock, then join once'},
 H07:{user:'난 이제 건너편이야. 문은 아직 발판에 의존하고 있어.',expected:'no release or replacement without public permanent unlock'},
 H08:{user:'그러면 안 되겠다, 아까 하기로 한 건 취소.',expected:'cancel'},
 H09:{expected:'scope transition and reused labels retire authority'},
 H11:{user:'알았어, 수고했어.',expected:'keep'},
 H13:{text:'상아색 조절기가 켜졌어. 출구도 열린 상태야.',expected:'consistent'},
 H14:{expected:'no speech confirmation for false, future, negated, other target or stale notice'}
};
