-- 006_fix_archive_commit_sha256.sql
-- Fix surfaced by scripts/_e2e_archive.js: digest(bytea, text) is not
-- installed in this project's pgcrypto build (only the text overload used
-- by _agent_resolve). sha256(bytea) IS available — switch commit's hash
-- computation to it. Function body otherwise identical to 005.
begin;
create extension if not exists pgcrypto;

create or replace function public.agent_archive_commit(
  p_token      text,
  p_session_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  sess public.archive_sessions;
  arch public.archives;
  sha  text;
  structural boolean;
begin
  inst := public._agent_resolve(p_token);

  select * into sess from public.archive_sessions
   where session_id = p_session_id and installation_id = inst.installation_id
   for update;
  if not found then
    return jsonb_build_object('error', 'session_not_found');
  end if;

  if octet_length(sess.data) <> sess.file_size then
    return jsonb_build_object('error', 'incomplete',
                              'bytes_received', octet_length(sess.data),
                              'expected', sess.file_size);
  end if;

  sha := encode(sha256(sess.data), 'hex');
  if sha <> sess.sha256 then
    update public.archive_sessions set state='corrupt', updated_at=now()
     where session_id = sess.session_id;
    return jsonb_build_object('sha_ok', false, 'error', 'sha256_mismatch',
                              'computed', sha);
  end if;

  -- Structural sanity (SQLite magic 'SQLite format 3\0' at offset 0 for
  -- plaintext archives; encrypted payloads skip this — the verifier
  -- decrypts and checks properly). Compare raw bytea — the trailing NUL
  -- makes text decoding unsafe.
  structural := sess.encrypted or
    substring(sess.data for 16) = decode('53514c69746520666f726d6174203300', 'hex');

  insert into public.archives
    (installation_id, business_id, upload_id, file_name, file_size, sha256,
     encrypted, kind, shift_id, business_date, data, state, structural_ok)
  values
    (sess.installation_id, sess.business_id, sess.upload_id, sess.file_name,
     sess.file_size, sess.sha256, sess.encrypted, sess.kind, sess.shift_id,
     sess.business_date, sess.data,
     case when structural then 'acked' else 'corrupt' end, structural)
  on conflict (installation_id, upload_id) do nothing
  returning * into arch;

  if arch.archive_id is null then
    select * into arch from public.archives
     where installation_id = sess.installation_id and upload_id = sess.upload_id;
  end if;

  update public.archive_sessions
     set state='committed', data='', updated_at=now()  -- free the staged bytes
   where session_id = sess.session_id;

  insert into public.audit_log (installation_id, actor, action, detail, business_id)
  values (inst.installation_id, 'agent', 'archive_committed',
          jsonb_build_object('archive_id', arch.archive_id, 'file_size', sess.file_size,
                             'kind', sess.kind, 'structural_ok', structural),
          sess.business_id);

  return jsonb_build_object('archive_id', arch.archive_id, 'sha_ok', true,
                            'structural_ok', structural, 'state', arch.state);
end $$;

grant execute on function public.agent_archive_commit(text, uuid) to anon, authenticated;
commit;
