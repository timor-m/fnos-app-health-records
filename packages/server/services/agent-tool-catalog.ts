export type AgentToolPolicy={name:string;scope:string;admin?:boolean;fnosOnly?:boolean;extraScopes?:string[]};
let catalog:readonly AgentToolPolicy[]=[];
export function setAgentToolCatalog(value:readonly AgentToolPolicy[]){catalog=value;}
export function agentToolCatalog(){return catalog;}
