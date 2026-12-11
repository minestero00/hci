# 관리자 운영 한눈에 보기

[연구자 작업실 열기](https://minestero00.github.io/hci/research.html)

```mermaid
---
config:
  flowchart:
    rankSpacing: 18
    padding: 10
---
flowchart TD
    Login["허용된 Google 계정으로 로그인"] --> Batch["새 배정표 만들기<br/>본 실험 또는 팀 내부 리허설 · 준비 인원은 6의 배수"]
    Batch --> Share["링크 복사 · 참가자 전원에게 같은 링크 공유"]
    Share --> Collect["배정표 새로고침 · 완료 인원 확인<br/>모집 종료 후 접수 닫기"]
    Collect --> Grade["블라인드 응답·점수 양식 CSV 다운로드<br/>독립 채점 2개 업로드 · 불일치 합의"]
    Grade --> Analysis["참가자·지표 CSV 다운로드 · 분석"]
```

배정표를 만들 때 **문의처·자료 보관·철회 안내**를 입력합니다. **배정표 열기 → 링크 복사**로 `?batch=` 주소를 발급하고 같은 배정표의 참가자에게 공유합니다. 응답은 **Firebase에 자동 저장**됩니다.

본 실험의 기본 준비 인원은 30명입니다. 본 실험 전 팀 내부 리허설로 화면과 데이터 저장만 확인하고, 리허설 응답은 분석에서 제외합니다.

[발송 전 확인과 복사용 안내문](https://minestero00.github.io/hci/pilot-research-guide.html#share) · [완료 인원과 접수 종료 확인](https://minestero00.github.io/hci/pilot-research-guide.html#collect)
