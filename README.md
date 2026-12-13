# HCI 단계별 힌트 학습 실험

완성 풀이를 바로 보는 학습과 오답 뒤 힌트를 받는 학습을 비교한다. 지원이 끝난 뒤 독립 시험의 실제 점수와 참가자의 영역별 예상 점수를 측정한다.

## 공개 화면

| 화면 | 사용 방법 |
| --- | --- |
| [참가자 체험](https://minestero00.github.io/hci/) | [단계별 힌트형](https://minestero00.github.io/hci/?condition=hint)과 [완성 풀이형](https://minestero00.github.io/hci/?condition=solution) 화면을 살펴본다. |
| [연구자 작업실](https://minestero00.github.io/hci/research.html) | 허용된 Google 계정으로 로그인한다. 배정표를 만들고 수집, 채점, 분석 자료를 관리한다. |
| [참가자 진행 가이드](https://minestero00.github.io/hci/pilot-guide.html) | 답과 풀이 입력, 시험 규칙, 완료 절차를 확인한다. |
| [연구자 운영 가이드](https://minestero00.github.io/hci/pilot-research-guide.html) | 참여 링크 발급부터 블라인드 채점과 CSV 내보내기까지 확인한다. |

본 실험 전 팀 내부 리허설로 화면과 데이터 저장만 확인하고, 리허설 응답은 분석에서 제외한다. 본 실험은 작업실에서 발급한 새 배정표 링크로 신규 완료 30명(조건별 15명)을 모집한다. 참가자가 마지막 설문을 제출하면 Firebase에 자동 저장하고 수신을 확인한다.

## 실험 문서

- [참가자가 하는 일 한 장 요약](docs/participant-quick-guide.md)
- [관리자 운영 한 장 요약](docs/admin-quick-guide.md)
- [표·흐름도 요약본](docs/hints-pilot-overview.md)
- [설계, 참가자 절차, 수집과 채점 상세본](docs/hints-pilot.md)
- [실험 이력, 실제 수집 집계와 분석](docs/experiment-results.md)
- [기획안 절별 교체 문안](docs/plan-revisions.md)

## 로컬 실행과 검증

Node.js 22 이상을 사용한다. GitHub Actions는 `main`에 푸시하면 테스트와 정적 빌드 후 Pages를 배포한다.

```sh
npm ci
npm run check
npm run dev
```

기본 참가자 체험은 `http://127.0.0.1:4173/hci/`에서 열린다. 브라우저에서 실제 배정표 링크와 연구자 로그인·수집 기능을 사용하면 설정된 Firebase 프로젝트에 연결한다. 배정과 권한은 Firebase CLI와 Java 21을 설치한 환경에서 `npm run test:allocation`으로 에뮬레이터를 사용해 확인한다.

Firestore 규칙을 바꾼 경우 Pages와 별도로 규칙을 배포한다. 실행 전에 대상 프로젝트와 권한 계정을 확인한다.

```sh
firebase deploy --only firestore:rules --project hci-judgment-20261107
```
