import {createServer} from 'vite';

/** Start the local Vite server in-process and close it without shell or child-process handling. */
export async function startViteServer(port){
  const server=await createServer({logLevel:'error',server:{host:'127.0.0.1',port,strictPort:true}});
  await server.listen();
  return {stop:()=>server.close()};
}
