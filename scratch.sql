begin;
create type test_status as enum ('draft', 'active');
create table test_table (status test_status);
insert into test_table values ('draft');
select case when status = 'draft' then 'rejected' else status end from test_table;
rollback;
