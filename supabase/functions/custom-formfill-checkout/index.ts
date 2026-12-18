import {handle} from './checkout.mjs';
Deno.serve(req=>handle(req,Deno.env.toObject()));
