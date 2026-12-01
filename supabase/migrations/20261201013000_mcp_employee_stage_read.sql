-- An assignee's task-status mutation reads the same RLS-visible stage
-- configuration as the ordinary StudioFlow interface before writing.
update private.ai_integration_read_endpoints
set admin_only=false
where path='/rpc/get_project_stage_configuration'
  and required_scope='studioflow:write';
