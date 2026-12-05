-- 새 볼륨(빈 데이터 디렉터리)으로 최초 기동할 때만 실행된다. 기존 볼륨에서는 다시 실행되지 않는다.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
