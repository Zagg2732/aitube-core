// 잡 자식 프로세스 진입점: ChildProcessJobRunner가 잡마다 별도 프로세스 그룹으로 fork한다.
// 실제 작업(yt2script 실행)은 16e가 채운다. 그 전에는 실행하지 않고 0이 아닌 코드로 끝나 잡이 미뤄진다.

/** 미구현 종료 코드 */
const UNIMPLEMENTED_EXIT_CODE = 1

console.error('잡 실행이 아직 구현되지 않았습니다.')
process.exitCode = UNIMPLEMENTED_EXIT_CODE
