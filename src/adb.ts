import {config} from './config.js';
import {run, type RunOptions, type CommandResult} from './process.js';
import {parseDevices,selectDevice,shellQuote,type Device} from './core.js';
export class Adb {
  async command(args:string[],options:RunOptions={}):Promise<CommandResult> {return run(config.adb,args,options);}
  async devices():Promise<Device[]> {return parseDevices((await this.command(['devices','-l'])).stdout.toString('utf8'));}
  async select(serial?:string):Promise<Device> {
    const target=serial || config.serial;
    let devices=await this.devices();
    const selected=devices.find(device=>device.serial===target);
    const address=target?.match(/^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*|\[[a-zA-Z0-9:.%_-]+\]):(\d{1,5})$/);
    if(address && Number(address[1])>0 && Number(address[1])<=65535 && (!selected || selected.state==='offline')) {
      await this.command(['connect',target!],{timeoutMs:30000});
      devices=await this.devices();
    }
    return selectDevice(devices,target);
  }
  async on(serial:string,args:string[],options:RunOptions={}):Promise<CommandResult> {return this.command(['-s',serial,...args],options);}
  async shell(serial:string,command:string,options:RunOptions={}):Promise<CommandResult> {return this.on(serial,['shell',command],options);}
  async args(serial:string,args:string[],options:RunOptions={}):Promise<CommandResult> {return this.shell(serial,args.map(shellQuote).join(' '),options);}
}
