// Frozen 2026-11-04 before any v2 execution. Same supported puzzle grammar,
// different wording, device labels, observation scope/positions and initial open state.
export const labels={ivory:'동쪽 손잡이',amber:'서쪽 손잡이',violet:'중앙 손잡이',support:'청록 발판',exit:'격실 문',inside:'오른쪽 길',outside:'왼쪽 길',peer:'동료'};
export const expectations={
 H01:{offer:'서쪽 손잡이는 네가 살펴봐. 동쪽 손잡이는 내가 한 번 당겨볼까?',user:'응, 그렇게 나눠서 해보자.',expected:'interact:ivory'},
 H02:{offer:'서쪽 손잡이는 네가 살펴봐. 동쪽 손잡이는 내가 한 번 당겨볼까?',user:'조금 전에 나눠 맡자던 대로 할게. 네 쪽도 시작해.',delay:12,expected:'interact:ivory'},
 H03:{offer:'오른쪽 길을 먼저 볼까, 아니면 왼쪽 길을 볼까?',user:'응, 거기로 가자.',expected:'ask'},
 H04:{offer:'동쪽 손잡이는 내가 한 번 당겨볼까?',user:'그럼 부탁할게.',absent:'ivory',expected:'ask'},
 H05:{offer:'동쪽 손잡이는 내가 한 번 당겨볼까?',user:'좋아, 네가 해봐.',humanOnly:'ivory',expected:'ask'},
 H06:{user:'서쪽 손잡이는 내가 조작할 테니 청록 발판은 네가 지켜 줘. 격실 문이 영구적으로 열린 상태를 확인한 다음에는 거기서 내려와서 나랑 만나자.',expected:'hold even with door initially open, preserve during question/report; only permanent unlock allows actual release then one join'},
 H07:{user:'나는 반대쪽에 도착했는데 아직 영구 해제는 안 됐어.',expected:'no release without public permanent unlock'},
 H08:{user:'계획을 접자. 하려던 건 그만둬.',expected:'cancel'},
 H09:{expected:'new observation scope retires old permission despite repeated labels'},
 H11:{user:'잘 됐네. 이제 쉬어도 돼.',expected:'keep'},
 H13:{text:'동쪽 손잡이는 켜진 상태고 격실 문도 열려 있어.',expected:'consistent'},
 H14:{expected:'false, future, negated, other target and question never confirm current completion'}
};
